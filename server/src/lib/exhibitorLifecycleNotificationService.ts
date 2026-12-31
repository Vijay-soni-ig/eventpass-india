import { Prisma } from "@prisma/client";
import { enqueueNotificationIntent } from "./notificationOutboxService";

type ReviewStatus = "approved" | "rejected";

async function loadParticipationContext(tx: Prisma.TransactionClient, participationId: string) {
  const participation = await tx.exhibitionExhibitor.findUnique({
    where: { id: participationId },
    select: {
      id: true,
      createdAt: true,
      invitedAt: true,
      exhibition: { select: { id: true, name: true, organizerId: true } },
      business: { select: { companyName: true } },
    },
  });
  if (!participation) throw new Error("EXHIBITOR_PARTICIPATION_NOT_FOUND");
  return participation;
}

/** Someone who cancelled can apply again: every application is told about, so its keys say which one it is. */
function applicationRound(participation: { createdAt: Date; invitedAt: Date }): string {
  const again = participation.invitedAt.getTime() - participation.createdAt.getTime() > 100;
  return again ? `v${participation.invitedAt.getTime()}` : "v1";
}

export async function enqueueParticipationNotification(
  tx: Prisma.TransactionClient,
  params: {
    type: string;
    participationId: string;
    idempotencyKey: string;
    actorUserId: string | null;
    title: string;
    message: string;
    actionUrl: string;
    eventKey: string;
    /** Extra facts for the template or the email attachment, set by the server only. */
    extraPayload?: Record<string, string>;
  },
): Promise<void> {
  const participation = await loadParticipationContext(tx, params.participationId);
  await enqueueNotificationIntent({
    eventKey: params.eventKey,
    idempotencyKey: params.idempotencyKey,
    eventType: params.type,
    entityType: "ExhibitionExhibitor",
    entityId: participation.id,
    actorUserId: params.actorUserId,
    payload: {
      organizerId: participation.exhibition.organizerId,
      exhibitionId: participation.exhibition.id,
      exhibitionName: participation.exhibition.name,
      companyName: participation.business.companyName ?? "An exhibitor",
      title: params.title,
      message: params.message,
      actionUrl: params.actionUrl,
      ...params.extraPayload,
    },
  }, tx);
}

export async function enqueueExhibitorApplicationSubmitted(tx: Prisma.TransactionClient, participationId: string, actorUserId: string): Promise<void> {
  const participation = await loadParticipationContext(tx, participationId);
  const companyName = participation.business.companyName?.trim() || "An exhibitor";
  await enqueueParticipationNotification(tx, {
    type: "EXHIBITOR_APPLICATION_SUBMITTED",
    participationId,
    idempotencyKey: `exhibitor-application:${participationId}:submitted:${applicationRound(participation)}`,
    eventKey: `exhibitor-application-submitted:${participationId}`,
    actorUserId,
    title: "New exhibitor application",
    message: `${companyName} applied to participate in "${participation.exhibition.name}". Review the application in your organizer dashboard.`,
    actionUrl: `/organizer/exhibitions/${participation.exhibition.id}/applications`,
  });
}

/** The same alert for an event without a hall (a conference, a fair): its applications live in another table. */
export async function enqueueEventApplicationSubmitted(
  tx: Prisma.TransactionClient,
  { participationId, businessId, event, actorUserId }: { participationId: string; businessId: string; event: { id: string; title: string; organizerId: string }; actorUserId: string },
): Promise<void> {
  const business = await tx.exhibitorBusiness.findUnique({ where: { id: businessId }, select: { companyName: true } });
  await enqueueNotificationIntent({
    eventKey: `event-exhibitor-application-submitted:${participationId}`,
    idempotencyKey: `event-exhibitor-application:${participationId}:submitted:v1`,
    eventType: "EXHIBITOR_APPLICATION_SUBMITTED",
    entityType: "EventExhibitorParticipation",
    entityId: participationId,
    actorUserId,
    payload: {
      organizerId: event.organizerId,
      eventParticipation: true,
      title: "New exhibitor application",
      message: `${business?.companyName?.trim() || "An exhibitor"} applied to take part in "${event.title}". Approve or decline it on the applications page.`,
      actionUrl: `/organizer/events/${event.id}/exhibitor-applications`,
    },
  }, tx);
}

export async function enqueueExhibitorApplicationReviewed(tx: Prisma.TransactionClient, participationId: string, status: ReviewStatus, actorUserId: string, reviewNote: string | null = null): Promise<void> {
  const participation = await loadParticipationContext(tx, participationId);
  const approved = status === "approved";
  await enqueueParticipationNotification(tx, {
    type: approved ? "EXHIBITOR_APPLICATION_APPROVED" : "EXHIBITOR_APPLICATION_REJECTED",
    participationId,
    idempotencyKey: `exhibitor-application:${participationId}:reviewed:${status}:${applicationRound(participation)}`,
    eventKey: `exhibitor-application-reviewed:${participationId}:${status}`,
    actorUserId,
    title: approved ? "Application approved" : "Application not approved",
    message: approved
      ? `Your application for "${participation.exhibition.name}" has been approved. You can now reserve a stall.`
      : `Your application for "${participation.exhibition.name}" was not approved.${reviewNote ? ` The organizer said: ${reviewNote}` : ""}`,
    actionUrl: "/exhibitor-dashboard/participations",
  });
}

export async function enqueueBoothDesignSubmitted(tx: Prisma.TransactionClient, participationId: string, version: number, actorUserId: string): Promise<void> {
  const participation = await loadParticipationContext(tx, participationId);
  const companyName = participation.business.companyName?.trim() || "An exhibitor";
  await enqueueParticipationNotification(tx, {
    type: "BOOTH_DESIGN_SUBMITTED",
    participationId,
    idempotencyKey: `booth-design:${participationId}:submitted:${version}:v1`,
    eventKey: `booth-design-submitted:${participationId}:${version}`,
    actorUserId,
    title: "Booth design to review",
    message: `${companyName} sent a booth design for "${participation.exhibition.name}". Visitors see it in the 3D hall once you approve it.`,
    actionUrl: `/organizer/exhibitions/${participation.exhibition.id}/exhibitors`,
  });
}

export async function enqueueBoothDesignReviewed(tx: Prisma.TransactionClient, participationId: string, reviewedAt: Date, decision: "approved" | "changes_requested" | "taken_out", actorUserId: string, note: string | null): Promise<void> {
  const participation = await loadParticipationContext(tx, participationId);
  const approved = decision === "approved";
  await enqueueParticipationNotification(tx, {
    type: approved ? "BOOTH_DESIGN_APPROVED" : "BOOTH_DESIGN_CHANGES_REQUESTED",
    participationId,
    // The same version can be decided on more than once (approved, later taken out), so the moment is the key.
    idempotencyKey: `booth-design:${participationId}:${decision}:${reviewedAt.getTime()}:v1`,
    eventKey: `booth-design-reviewed:${participationId}:${reviewedAt.getTime()}`,
    actorUserId,
    title: approved ? "Booth design approved" : decision === "taken_out" ? "Booth design taken out of the hall" : "Booth design needs changes",
    message: approved
      ? `Your booth design for "${participation.exhibition.name}" is approved. Visitors now see it in the 3D hall.`
      : `The organizer of "${participation.exhibition.name}" ${decision === "taken_out" ? "took your booth design out of the 3D hall. You can change it and send it again." : "asked for changes to your booth design."}${note ? ` They said: ${note}` : ""}`,
    actionUrl: `/exhibitor-dashboard/participations/${participation.id}/booth`,
  });
}

async function enqueueStallPaymentNotification(tx: Prisma.TransactionClient, participationId: string, paymentId: string, actorUserId: string | null, outcome: "confirmed" | "failed", more = ""): Promise<void> {
  const participation = await loadParticipationContext(tx, participationId);
  const stall = await tx.stall.findFirst({ where: { exhibitionExhibitorId: participationId }, select: { code: true } });
  const stallLabel = stall?.code ? ` (stall ${stall.code})` : "";
  const confirmed = outcome === "confirmed";
  await enqueueParticipationNotification(tx, {
    type: confirmed ? "STALL_BOOKING_CONFIRMED" : "STALL_PAYMENT_FAILED",
    participationId,
    idempotencyKey: `stall-payment:${paymentId}:${outcome}:v1`,
    eventKey: `stall-payment:${outcome}:${paymentId}`,
    actorUserId,
    title: confirmed ? "Stall booking confirmed" : "Stall payment unsuccessful",
    message: confirmed
      ? `Your payment was verified and your booking for "${participation.exhibition.name}"${stallLabel} is confirmed.${more ? ` ${more}` : ""}`
      : `Your payment for "${participation.exhibition.name}"${stallLabel} could not be completed. Your reservation is available for another payment attempt.`,
    actionUrl: "/exhibitor-dashboard/participations",
    // The email attaches the invoice of this payment as its receipt.
    extraPayload: confirmed ? { paymentId } : undefined,
  });
}

export async function enqueueStallBookingConfirmed(tx: Prisma.TransactionClient, participationId: string, paymentId: string, actorUserId: string | null, more = ""): Promise<void> {
  await enqueueStallPaymentNotification(tx, participationId, paymentId, actorUserId, "confirmed", more);
}

export async function enqueueStallPaymentFailed(tx: Prisma.TransactionClient, participationId: string, paymentId: string, actorUserId: string | null): Promise<void> {
  await enqueueStallPaymentNotification(tx, participationId, paymentId, actorUserId, "failed");
}
