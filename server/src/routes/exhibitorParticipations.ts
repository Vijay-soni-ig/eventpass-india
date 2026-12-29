import { Router } from "express";
import { MAX_WAITLIST_ENTRIES, joinStallWaitlist, leaveStallWaitlist, listStallWaitlist, processStallWaitlist } from "../lib/stallWaitlist";
import { buyerOrder, buyerPayment } from "../lib/buyerPayment";
import { canReserveDespiteHold } from "../lib/stallHolds";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { can, exhibitorCan } from "../lib/permissions";
import type { Permission } from "../lib/permissions";
import { prisma } from "../lib/prisma";
import { requireAuth, requireExhibitorBusinessAccess } from "../middleware/auth";
import { exhibitorBusinessIdsWithPermission, hasAnyExhibitorMembership, isPlatformAdmin } from "../lib/access";
import { BUSINESS_NAME_REQUIRED, exhibitorBusinessHasName, resolveExhibitorBusinessId } from "../lib/exhibitorBusiness";
import { resolveActiveBusinessSelection } from "../lib/exhibitorBusinessSelection";
import { createPaymentRecord, createProviderOrderForPayment, applyPaymentOutcome } from "../lib/paymentService";
import { PROMO_MESSAGES, PromoCodeError, resolvePromoCode } from "../lib/promoCodes";
import { PaymentAccountError } from "../lib/paymentAccounts";
import { getPublishedFloorPlan, getPublishedFloorPlans } from "../lib/floorPlanQueries";
import { lockStallForUpdate, expireStallIfEligible, recordReservationExpiryAudit, releaseExpiredReservations, RESERVATION_EXPIRY_MS } from "../lib/stallReservationExpiry";
import { exhibitorParticipationMutationRateLimit, exhibitorStallReservationRateLimit, exhibitorPaymentMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { boothDesignSchema, boothDesignSelect, boothDesignView, eventIsOver } from "../lib/boothDesign";
import { assertStallTurn, SaleLineError, takeTurn } from "../lib/saleLine";
import { auditStallReleased, closeOpenStallPayment, endStallClaims, offerFreedStalls, stallBookingClosed, stallBookingClosedSelect } from "../lib/stallRelease";
import { compareStallCodes } from "../lib/stallCodes";
import { enqueueBoothDesignSubmitted, enqueueExhibitorApplicationSubmitted } from "../lib/exhibitorLifecycleNotificationService";
import { autoApproveIfEligible } from "../lib/exhibitorAutoApproval";
import { buildExhibitorStallFinancialSummary } from "../lib/exhibitorStallFinancialSummary";
import { auditBlockedBooking, bookingBlockedBody, getBookingEligibility } from "../lib/exhibitorBookingEligibility";
import { createExhibitorPassToken } from "../lib/exhibitorPass";
import { buildStallInvoice } from "../lib/exhibitorInvoice";
import { generateQrDataUrl } from "../lib/qrcode";
import { FIRST_STALL_BOOKING, LIVE_STALL_BOOKING, STALL_SCHEDULE_SELECT, createStallSchedule, dayKey, endStallSchedules, getStallPlanOffer, lockSchedule, planToday, stallScheduleView, type StallPlanOffer } from "../lib/stallPaymentPlans";
import { planHasOpenRefund } from "../lib/stallPlanRelease";

const router = Router();

router.use(requireAuth, requireExhibitorBusinessAccess);

// Membership mutations lock the business row first. Participation writes use
// the same lock order, then re-read the caller's active membership and role
// inside the write transaction so revocation/demotion cannot race the write.
async function lockAndCheckExhibitorManage(
  tx: Prisma.TransactionClient,
  userId: string,
  businessId: string,
  isPlatformAdmin: boolean
): Promise<boolean> {
  await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${businessId} FOR UPDATE`;
  if (isPlatformAdmin) return true;
  const membership = await tx.exhibitorMembership.findFirst({
    where: {
      exhibitorBusinessId: businessId,
      userId,
      status: "active",
      business: { suspended: false },
    },
    select: { role: true, customPermissions: true },
  });

  return !!membership && exhibitorCan(membership, "exhibitionExhibitor:manage");
}

/**
 * Read participation and payment data only while the caller's current
 * membership is revalidated under the same business-row lock used by
 * membership mutations. The initial ID lookup is only a candidate set;
 * it is never treated as final authorization.
 */
async function withExhibitorReadPermission<T>(
  user: Parameters<typeof exhibitorBusinessIdsWithPermission>[0],
  permission: Permission,
  operation: (tx: Prisma.TransactionClient, authorizedBusinessIds: string[]) => Promise<T>,
): Promise<T> {
  const candidateBusinessIds = await exhibitorBusinessIdsWithPermission(user, permission);
  return prisma.$transaction(async (tx) => {
    const authorizedBusinessIds: string[] = [];
    for (const businessId of [...candidateBusinessIds].sort()) {
      await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${businessId} FOR UPDATE`;
      if (user.platformRole === "super_admin") {
        authorizedBusinessIds.push(businessId);
        continue;
      }
      const membership = await tx.exhibitorMembership.findFirst({
        where: {
          exhibitorBusinessId: businessId,
          userId: user.id,
          status: "active",
          business: { suspended: false },
        },
        select: { role: true, customPermissions: true },
      });
      if (membership && exhibitorCan(membership, permission)) {
        authorizedBusinessIds.push(businessId);
      }
    }
    return operation(tx, authorizedBusinessIds);
  });
}

/**
 * `?businessId=` narrows a list to one of the caller's businesses (the one picked in the business selector).
 * Returns the id to narrow to, null for "all my businesses", or "forbidden" when it is not one of theirs.
 */
async function requestedBusiness(
  req: { query: Record<string, unknown>; user?: Parameters<typeof exhibitorBusinessIdsWithPermission>[0] },
  permission: Permission,
): Promise<string | null | "forbidden"> {
  const businessId = typeof req.query.businessId === "string" && req.query.businessId ? req.query.businessId : null;
  if (!businessId) return null;
  const allowed = await exhibitorBusinessIdsWithPermission(req.user!, permission);
  return allowed.includes(businessId) ? businessId : "forbidden";
}

const narrowTo = (businessIds: string[], only: string | null) => (only ? businessIds.filter((id) => id === only) : businessIds);

// "Exhibitions my business participates in" — the exhibitor-side mirror of
// organizer's exhibitions.ts. Access is scoped to ExhibitionExhibitor rows
// for businesses the caller has an active membership in; a business that
// hasn't applied to (or had an application approved for) an exhibition
// never appears.
router.get("/", async (req, res) => {
  const only = await requestedBusiness(req, "exhibitionExhibitor:view");
  if (only === "forbidden") return res.status(403).json({ error: "You are not a member of that business" });
  // Holds that ran out are over here too. Otherwise the exhibitor keeps "Hold ended" on a booking they can neither
  // pay for nor choose a new stall in, until somebody else happens to open the exhibition.
  const lapsed = await prisma.exhibitionExhibitor.findMany({
    where: {
      exhibitorBusinessId: { in: narrowTo(await exhibitorBusinessIdsWithPermission(req.user!, "exhibitionExhibitor:view"), only) },
      status: "stall_reserved",
      stalls: { some: { status: "reserved", reservedAt: { lte: new Date(Date.now() - RESERVATION_EXPIRY_MS) } } },
    },
    select: { exhibitionId: true },
    distinct: ["exhibitionId"],
  });
  for (const { exhibitionId } of lapsed) await releaseExpiredReservations(exhibitionId);
  const participations = await withExhibitorReadPermission(
    req.user!,
    "exhibitionExhibitor:view",
    async (tx, authorizedIds) => {
      const businessIds = narrowTo(authorizedIds, only);
      return businessIds.length
      ? await tx.exhibitionExhibitor.findMany({
          where: {
            exhibitorBusinessId: { in: businessIds },
            exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] },
          },
          include: {
            exhibition: {
              include: {
                event: {
                  select: {
                    id: true, title: true, description: true,
                    category: { select: { name: true } },
                    coverImageUrl: true, venue: true, city: true,
                    startDate: true, endDate: true, status: true, visibility: true,
                    refundPolicy: true, terms: true, timezone: true, stallBookingOpensAt: true,
                  },
                },
              },
            },
            stalls: true,
            stallBookings: { where: { payment: { is: { status: "paid", amount: 0 } } }, select: { id: true }, take: 1 },
            // The payment plan they are on, or the last one that ended because a part was missed.
            paymentSchedules: { where: { status: { in: ["ACTIVE", "COMPLETED", "RELEASED"] } }, orderBy: { createdAt: "desc" }, take: 1, select: STALL_SCHEDULE_SELECT },
            // Stalls the organizer is holding for this participation (see stallHolds.ts).
            heldStalls: {
              where: { status: "available", OR: [{ heldUntil: null }, { heldUntil: { gt: new Date() } }] },
              select: { id: true, code: true, stallType: true, size: true, price: true, heldUntil: true, holdNote: true },
            },
          },
          orderBy: { createdAt: "desc" },
        })
      : [];
    },
  );
  // When an unpaid stall hold lapses (stallReservationExpiry.ts). Only a stall_reserved hold
  // expires on this clock; payment_pending is governed by the payment attempt instead.
  const holdExpiresAt = (participation: Pick<(typeof participations)[number], "status" | "stalls">) => {
    if (participation.status !== "stall_reserved") return null;
    const reservedAt = participation.stalls.find((stall) => stall.status === "reserved" && stall.reservedAt)?.reservedAt;
    return reservedAt ? new Date(reservedAt.getTime() + RESERVATION_EXPIRY_MS).toISOString() : null;
  };
  const canonicalParticipations = participations.map(({ stallBookings: freeBookings, paymentSchedules: [schedule], ...row }) => {
    // Nothing was paid, so there is nothing to refund: they can cancel it themselves.
    const paymentPlan = schedule && row.status === (schedule.status === "RELEASED" ? "cancelled" : "confirmed")
      ? stallScheduleView(schedule, planToday(new Date(), row.exhibition.event?.timezone))
      : null;
    const participation = { ...row, freeBooking: row.status === "confirmed" && freeBookings.length > 0, paymentPlan };
    const event = participation.exhibition.event;
    if (!event) return { ...participation, holdExpiresAt: holdExpiresAt(participation) };
    return {
      ...participation,
      holdExpiresAt: holdExpiresAt(participation),
      exhibition: {
        ...participation.exhibition,
        eventId: event.id,
        name: event.title,
        description: event.description,
        category: event.category?.name ?? participation.exhibition.category,
        coverImageUrl: event.coverImageUrl,
        venue: event.venue,
        city: event.city,
        startDate: event.startDate,
        endDate: event.endDate,
        status: event.status === "DRAFT" ? "draft" : event.status === "PUBLISHED" ? "live" : event.status === "PAUSED" ? "paused" : event.status === "COMPLETED" ? "completed" : event.status.toLowerCase(),
        visibility: event.visibility,
        refundPolicy: event.refundPolicy,
        terms: event.terms,
        timezone: event.timezone,
        stallBookingOpensAt: event.stallBookingOpensAt,
      },
    };
  });
  res.json({ participations: canonicalParticipations });
});

// -------- 1. Apply to an exhibition --------

const applySchema = z.object({ exhibitionId: z.string() });

router.post("/", exhibitorParticipationMutationRateLimit, async (req, res) => {
  const parsed = applySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const exhibition = await prisma.exhibition.findFirst({
    where: {
      id: parsed.data.exhibitionId,
      OR: [
        { event: { status: "PUBLISHED", visibility: "public", archivedAt: null } },
        { eventId: null, status: "live", visibility: "public" },
      ],
    },
  });
  if (!exhibition) return res.status(404).json({ error: "Exhibition not found" });

  // A brand-new exhibitor account (no business/membership yet) can still
  // apply — this bootstraps their ExhibitorBusiness as "owner", mirroring
  // the same first-use pattern already used for organizer creation and
  // business-profile setup elsewhere in the API. A user who already has a
  // membership but the wrong role (e.g. staff) is denied outright, never
  // silently handed a second, brand-new business as a side-channel.
  const manageableIds = await exhibitorBusinessIdsWithPermission(req.user!, "exhibitionExhibitor:manage");
  const requestedBusinessId = req.get("X-Exhibitor-Business-Id")?.trim();
  let businessId: string;
  if (manageableIds.length > 0 || requestedBusinessId) {
    const selection = resolveActiveBusinessSelection(manageableIds, requestedBusinessId);
    if ("error" in selection) return res.status(selection.status).json({ error: selection.error });
    if (!selection.businessId) {
      return res.status(403).json({ error: "You do not have permission to apply on behalf of your exhibitor business" });
    }
    businessId = selection.businessId;
  } else if (await hasAnyExhibitorMembership(req.user!.id)) {
    return res.status(403).json({ error: "You do not have permission to apply on behalf of your exhibitor business" });
  } else {
    businessId = await resolveExhibitorBusinessId(req.user!.id);
  }
  // Keep the unique lookup as a fast, friendly path. The insert is still
  // protected by the database unique constraint, while the transaction below
  // locks the business and revalidates membership/role immediately before
  // creating the participation.
  const existing = await prisma.exhibitionExhibitor.findUnique({
    where: { exhibitionId_exhibitorBusinessId: { exhibitionId: exhibition.id, exhibitorBusinessId: businessId } },
  });
  // Cancelling by mistake is not for good: they can apply again and the organizer decides again. A rejection stands.
  if (existing && existing.status !== "cancelled") return res.status(409).json({ error: "You have already applied to this exhibition" });
  // Organizers see the business name on the application: a business still without one names itself first.
  if (!(await exhibitorBusinessHasName(businessId))) return res.status(422).json(BUSINESS_NAME_REQUIRED);

  try {
    const participation = await prisma.$transaction(async (tx) => {
      // The public-availability check above is only a fast preflight. Serialize
      // creation against organizer publication/archive changes, then re-read
      // the current Exhibition and linked Event before creating the application.
      await tx.$queryRaw`SELECT "id" FROM "exhibitions" WHERE "id" = ${exhibition.id} FOR UPDATE`;
      const currentExhibition = await tx.exhibition.findUnique({
        where: { id: exhibition.id },
        select: { eventId: true },
      });
      if (!currentExhibition) return null;

      // Legacy Exhibition updates lock the Exhibition row before synchronizing
      // its linked Event. Use the same order so an Event publish/archive update
      // cannot race the eligibility check below.
      if (currentExhibition.eventId) {
        await tx.$queryRaw`SELECT "id" FROM "events" WHERE "id" = ${currentExhibition.eventId} FOR UPDATE`;
      }
      const stillPublic = await tx.exhibition.findFirst({
        where: {
          id: exhibition.id,
          OR: [
            { event: { status: "PUBLISHED", visibility: "public", archivedAt: null } },
            { eventId: null, status: "live", visibility: "public" },
          ],
        },
        select: { id: true },
      });
      if (!stillPublic) return null;

      const allowed = await lockAndCheckExhibitorManage(
        tx, req.user!.id, businessId, req.user!.platformRole === "super_admin"
      );
      if (!allowed) return null;
      if (existing) {
        const again = await tx.exhibitionExhibitor.updateMany({
          where: { id: existing.id, status: "cancelled" },
          data: { status: "applied", invitedAt: new Date(), confirmedAt: null, boothNumber: null, reviewNote: null },
        });
        if (again.count === 0) return "already_applied" as const;
      }
      const created = existing
        ? await tx.exhibitionExhibitor.findUniqueOrThrow({ where: { id: existing.id } })
        : await tx.exhibitionExhibitor.create({ data: { exhibitionId: exhibition.id, exhibitorBusinessId: businessId, status: "applied" } });
      await enqueueExhibitorApplicationSubmitted(tx, created.id, req.user!.id);
      return created;
    });
    if (!participation) return res.status(404).json({ error: "Exhibitor business access changed. Refresh and try again." });
    if (participation === "already_applied") return res.status(409).json({ error: "You have already applied to this exhibition" });
    // Optional organizer setting; never changes the outcome of the application itself.
    // Someone who comes back after a cancellation waits for the organizer, who may be the one who cancelled them.
    const autoApproved = !existing && await autoApproveIfEligible(participation.id, req.user!.id);
    res.status(201).json({ participation: autoApproved ? { ...participation, status: "approved" } : participation, autoApproved });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ error: "You have already applied to this exhibition" });
    }
    throw err;
  }
});

// -------- 3. Withdraw / cancel a participation --------

/** Gives back a confirmed stall nothing was paid for. "not_free" leaves everything as it was: money goes through a refund. */
async function cancelFreeBooking(
  user: { id: string; platformRole: string | null },
  existing: { id: string; exhibitorBusinessId: string; exhibitionId: string },
): Promise<"cancelled" | "forbidden" | "not_free"> {
  const result = await prisma.$transaction(async (tx) => {
    if (!(await lockAndCheckExhibitorManage(tx, user.id, existing.exhibitorBusinessId, user.platformRole === "super_admin"))) return "forbidden" as const;
    const paid = await tx.stallBooking.findMany({
      where: { exhibitionExhibitorId: existing.id, payment: { is: { status: { in: ["paid", "partially_refunded"] } } } },
      select: { id: true, stallId: true, payment: { select: { id: true, amount: true } } },
    });
    const [booking] = paid;
    if (paid.length !== 1 || !booking.payment || Number(booking.payment.amount) !== 0) return "not_free" as const;
    await lockStallForUpdate(tx, booking.stallId);
    const released = await tx.stall.updateMany({
      where: { id: booking.stallId, status: "sold", exhibitionExhibitorId: existing.id },
      data: { status: "available", exhibitionExhibitorId: null, reservedAt: null },
    });
    if (released.count !== 1) return "not_free" as const;
    // The entry pass is only given for a paid booking, so this ends it too.
    await tx.payment.update({ where: { id: booking.payment.id }, data: { status: "cancelled" } });
    await tx.stallBooking.update({ where: { id: booking.id }, data: { paymentStatus: "cancelled" } });
    await tx.exhibitionExhibitor.updateMany({ where: { id: existing.id, status: "confirmed" }, data: { status: "cancelled" } });
    await endStallClaims(tx, existing.id);
    return { stallId: booking.stallId };
  });
  if (typeof result === "string") return result;
  await logAudit({
    actorUserId: user.id,
    action: "exhibitor.participation_cancelled",
    entityType: "ExhibitionExhibitor",
    entityId: existing.id,
    metadata: { previousStatus: "confirmed", status: "cancelled", stallId: result.stallId, free: true },
  });
  await offerFreedStalls(existing.exhibitionId);
  return "cancelled";
}

router.patch("/:id/cancel", exhibitorParticipationMutationRateLimit, async (req, res) => {
  const businessIds = await exhibitorBusinessIdsWithPermission(req.user!, "exhibitionExhibitor:manage");
  const existing = businessIds.length
    ? await prisma.exhibitionExhibitor.findFirst({
        where: { id: req.params.id, exhibitorBusinessId: { in: businessIds }, exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] } },
      })
    : null;
  if (!existing) return res.status(404).json({ error: "Participation not found" });
  if (existing.status === "confirmed") {
    const outcome = await cancelFreeBooking(req.user!, existing);
    if (outcome === "cancelled") return res.json({ participation: await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: existing.id } }) });
    if (outcome === "forbidden") return res.status(404).json({ error: "Participation not found" });
  }
  if (existing.status !== "applied" && existing.status !== "approved" && existing.status !== "stall_reserved") {
    return res.status(409).json({
      error: "Only an application without a stall or a stall reservation with no active payment can be cancelled. Complete or resolve any payment attempt first.",
    });
  }

  // A reserved-but-unpaid stall can be safely released on explicit withdrawal.
  // Use the same stall-row lock as selection, payment initiation and expiry.
  // Payment-pending/paid states are deliberately rejected: a late provider
  // capture must never be detached from inventory by a cancellation request.
  const cancelled = await prisma.$transaction(async (tx) => {
    const allowed = await lockAndCheckExhibitorManage(
      tx, req.user!.id, existing.exhibitorBusinessId, req.user!.platformRole === "super_admin"
    );
    if (!allowed) return { kind: "forbidden" as const };

    if (existing.status === "applied" || existing.status === "approved") {
      const updated = await tx.exhibitionExhibitor.updateMany({
        where: { id: existing.id, exhibitorBusinessId: existing.exhibitorBusinessId, status: existing.status },
        data: { status: "cancelled" },
      });
      if (updated.count === 1) await endStallClaims(tx, existing.id);
      return updated.count === 1
        ? { kind: "cancelled" as const, previousStatus: existing.status, stallId: null }
        : { kind: "changed" as const };
    }

    const candidate = await tx.stall.findFirst({
      where: { exhibitionExhibitorId: existing.id, status: "reserved" },
      select: { id: true },
    });
    if (!candidate) return { kind: "changed" as const };
    const locked = await lockStallForUpdate(tx, candidate.id);
    if (!locked || locked.status !== "reserved" || locked.exhibitionExhibitorId !== existing.id) {
      return { kind: "changed" as const };
    }
    const current = await tx.exhibitionExhibitor.findUnique({
      where: { id: existing.id },
      select: { status: true, exhibitorBusinessId: true },
    });
    if (!current || current.status !== "stall_reserved" || current.exhibitorBusinessId !== existing.exhibitorBusinessId) {
      return { kind: "changed" as const };
    }
    const released = await tx.stall.updateMany({
      where: { id: locked.id, status: "reserved", exhibitionExhibitorId: existing.id },
      data: { status: "available", exhibitionExhibitorId: null, reservedAt: null },
    });
    if (released.count !== 1) return { kind: "changed" as const };
    const updated = await tx.exhibitionExhibitor.updateMany({
      where: { id: existing.id, exhibitorBusinessId: existing.exhibitorBusinessId, status: "stall_reserved" },
      data: { status: "cancelled" },
    });
    if (updated.count !== 1) throw new Error("PARTICIPATION_CANCEL_RACE");
    await endStallClaims(tx, existing.id);
    return { kind: "cancelled" as const, previousStatus: "stall_reserved" as const, stallId: locked.id };
  });
  if (cancelled.kind === "forbidden") {
    return res.status(404).json({ error: "Participation not found" });
  }
  if (cancelled.kind === "changed") {
    return res.status(409).json({ error: "This application or reservation has changed. Refresh and try again." });
  }

  const participation = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: existing.id } });
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibitor.participation_cancelled",
    entityType: "ExhibitionExhibitor",
    entityId: existing.id,
    metadata: { previousStatus: cancelled.previousStatus, status: "cancelled", stallId: cancelled.stallId },
  });
  await offerFreedStalls(existing.exhibitionId);
  res.json({ participation });
});

// -------- 4/5. Select & reserve a stall (only once approved) --------

/** `change` says they know they already hold a stall and want this one instead. */
const selectStallSchema = z.object({ stallId: z.string(), change: z.boolean().optional() });

const ALREADY_HOLD = "You already hold a stall for this exhibition. Pay for it, change it or release it first.";
const STALL_TAKEN = "That stall was just taken by someone else. Please pick another.";
const MONEY_MAY_BE_IN = "We are still checking your payment for this stall. Wait a few minutes and refresh before changing it.";

router.post("/:id/stall", exhibitorStallReservationRateLimit, async (req, res) => {
  const participation = await findOwnParticipation(req.user!, req.params.id);
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  const parsed = selectStallSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const change = parsed.data.change === true;
  if (participation.status === "confirmed") {
    return res.status(409).json({ error: "Your stall is confirmed, so it can't be changed here. Contact the organizer." });
  }
  const holdsStall = participation.status === "stall_reserved" || participation.status === "payment_pending";
  if (holdsStall && !change) return res.status(409).json({ error: ALREADY_HOLD, code: "ALREADY_HOLDS_STALL" });
  if (!holdsStall && participation.status !== "approved") {
    return res.status(400).json({ error: "Your application must be approved before selecting a stall" });
  }
  const closed = stallBookingClosed(participation.exhibition);
  if (closed) return res.status(409).json({ error: closed, code: "EVENT_OVER" });

  // KYC gate (preflight): unverified, rejected or suspended businesses may
  // browse stalls but must not hold inventory. Re-checked under the business
  // lock inside the transaction below so a revocation cannot race this write.
  const reserveEligibility = await getBookingEligibility(participation.exhibitorBusinessId);
  if (!reserveEligibility.eligible) {
    await auditBlockedBooking({
      actorUserId: req.user!.id,
      businessId: participation.exhibitorBusinessId,
      action: "stall_reserve",
      participationId: participation.id,
      eligibility: reserveEligibility,
    });
    return res.status(403).json(bookingBlockedBody(reserveEligibility));
  }

  let lineEventId: string | null;
  try {
    lineEventId = await assertStallTurn(participation.exhibitionId, participation.id, participation.exhibitorBusinessId, parsed.data.stallId);
  } catch (error) {
    if (error instanceof SaleLineError) return res.status(error.status).json({ error: error.message, code: error.code });
    throw error;
  }

  // A checkout that was started but not paid is closed first, and only when the gateway holds no money for it. Their
  // old stall stays reserved until the new one is theirs.
  if (participation.status === "payment_pending") {
    const target = await prisma.stall.findFirst({ where: { id: parsed.data.stallId, exhibitionId: participation.exhibitionId }, select: { status: true, heldForId: true, heldUntil: true } });
    if (!target) return res.status(404).json({ error: "Stall not found" });
    if (target.status !== "available" || !canReserveDespiteHold(target, participation.id)) return res.status(409).json({ error: STALL_TAKEN });
    if ((await closeOpenStallPayment(participation.id)) === "money_may_be_in") return res.status(409).json({ error: MONEY_MAY_BE_IN, code: "PAYMENT_BEING_CHECKED" });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const allowed = await lockAndCheckExhibitorManage(
        tx, req.user!.id, participation.exhibitorBusinessId, req.user!.platformRole === "super_admin"
      );
      if (!allowed) return { kind: "forbidden" as const };
      const lockedEligibility = await getBookingEligibility(participation.exhibitorBusinessId, tx);
      if (!lockedEligibility.eligible) return { kind: "kyc_blocked" as const, eligibility: lockedEligibility };
      // The business lock above serializes this participation's own requests, so what it holds can be read now.
      const current = await tx.exhibitionExhibitor.findUniqueOrThrow({ where: { id: participation.id }, select: { status: true, stalls: { where: { status: "reserved" }, select: { id: true } } } });
      const own = current.status === "stall_reserved" ? current.stalls[0] : undefined;
      if (own && !change) throw new Error("ALREADY_HOLDS");
      if (own?.id === parsed.data.stallId) throw new Error("SAME_STALL");
      if (current.status !== "approved" && !own) throw new Error("PARTICIPATION_CHANGED");
      // Both rows in id order, so two exhibitors changing into each other's stall wait in turn instead of deadlocking.
      if (own && own.id < parsed.data.stallId) await lockStallForUpdate(tx, own.id);
      // Phase 30 (FP-05): lock the stall row before making any decision — the
      // same lock exhibitorParticipations.ts's /:id/payment route takes on
      // this same row, so the two can never both act on a stale read of each
      // other's outcome (see stallReservationExpiry.ts's file-level comment
      // for the full race this closes).
      const locked = await lockStallForUpdate(tx, parsed.data.stallId);
      if (!locked || locked.exhibitionId !== participation.exhibitionId) throw new Error("STALL_NOT_FOUND");

      let expiredFrom: string | undefined;
      let expiredHold: string | undefined;
      let claimable = locked.status === "available";
      if (!claimable) {
        const expiry = await expireStallIfEligible(tx, locked);
        if (expiry.expired) {
          claimable = true;
          expiredFrom = expiry.participationId;
          expiredHold = expiry.hold;
        }
      }
      if (!claimable) throw new Error("STALL_UNAVAILABLE");
      // An organizer hold keeps the stall for one participation (see stallHolds.ts).
      if (!canReserveDespiteHold(locked, participation.id)) throw new Error("STALL_HELD");
      if (own) {
        await lockStallForUpdate(tx, own.id);
        const back = await tx.stall.updateMany({
          where: { id: own.id, status: "reserved", exhibitionExhibitorId: participation.id },
          data: { status: "available", exhibitionExhibitorId: null, reservedAt: null },
        });
        if (back.count !== 1) throw new Error("PARTICIPATION_CHANGED");
      }

      // Conditional update guards against a concurrent request reserving the
      // same stall between the checks above and this write (the TOCTOU race
      // the original single-buyer stall-booking endpoint was vulnerable to) —
      // the row lock above already serializes concurrent callers here, but
      // the WHERE clause is kept as defense in depth rather than relying on
      // lock ordering alone.
      const claimed = await tx.stall.updateMany({
        where: { id: locked.id, status: "available", OR: [{ heldForId: null }, { heldUntil: { lte: new Date() } }, { heldForId: participation.id }] },
        data: { status: "reserved", exhibitionExhibitorId: participation.id, reservedAt: new Date(), heldForId: null, heldUntil: null, holdNote: null },
      });
      if (claimed.count === 0) throw new Error("STALL_UNAVAILABLE");
      if (lineEventId) await takeTurn(tx, lineEventId, "STALLS", participation.exhibitorBusinessId, new Date());

      // A stall taken from the waitlist (or any other way) ends this exhibitor's place in its queue.
      await tx.stallWaitlistEntry.updateMany({
        where: { stallId: locked.id, participationId: participation.id, status: { in: ["waiting", "offered"] } },
        data: { status: "fulfilled" },
      });

      const updatedParticipation = await tx.exhibitionExhibitor.updateMany({
        where: { id: participation.id, status: own ? "stall_reserved" : "approved" },
        data: { status: "stall_reserved" },
      });
      if (updatedParticipation.count === 0) throw new Error("PARTICIPATION_CHANGED");

      const full = await tx.exhibitionExhibitor.findUniqueOrThrow({
        where: { id: participation.id },
        include: { stalls: true },
      });
      return { kind: "reserved" as const, full, expiredFrom, expiredHold, stallId: locked.id, releasedId: own?.id };
    });

    if (result.kind === "forbidden") {
      return res.status(404).json({ error: "Participation not found" });
    }
    if (result.kind === "kyc_blocked") {
      await auditBlockedBooking({
        actorUserId: req.user!.id,
        businessId: participation.exhibitorBusinessId,
        action: "stall_reserve",
        participationId: participation.id,
        eligibility: result.eligibility,
      });
      return res.status(403).json(bookingBlockedBody(result.eligibility));
    }
    if (result.expiredFrom) {
      await recordReservationExpiryAudit(participation.exhibitionId, result.stallId, result.expiredFrom, result.expiredHold);
    }
    await logAudit({
      actorUserId: req.user!.id,
      action: "stall.reserved",
      entityType: "Stall",
      entityId: result.stallId,
      metadata: { exhibitionId: participation.exhibitionId, participationId: participation.id, exhibitorBusinessId: participation.exhibitorBusinessId, ...(result.releasedId ? { changedFrom: result.releasedId } : {}) },
    });
    if (result.releasedId) await auditStallReleased(req.user!.id, result.releasedId, { exhibitionId: participation.exhibitionId, participationId: participation.id, changedTo: result.stallId });
    // The old stall, or an offer they did not take, goes to whoever is waiting for it.
    await offerFreedStalls(participation.exhibitionId);
    res.json({ participation: result.full });
  } catch (err) {
    if (err instanceof SaleLineError) return res.status(err.status).json({ error: err.message, code: err.code });
    if (err instanceof Error && err.message === "STALL_NOT_FOUND") {
      return res.status(404).json({ error: "Stall not found" });
    }
    if (err instanceof Error && err.message === "STALL_HELD") {
      return res.status(409).json({ error: "That stall is being held for another exhibitor. Please pick another." });
    }
    if (err instanceof Error && err.message === "STALL_UNAVAILABLE") return res.status(409).json({ error: STALL_TAKEN });
    if (err instanceof Error && err.message === "ALREADY_HOLDS") return res.status(409).json({ error: ALREADY_HOLD, code: "ALREADY_HOLDS_STALL" });
    if (err instanceof Error && err.message === "SAME_STALL") return res.status(409).json({ error: "This is already your stall." });
    if (err instanceof Error && err.message === "PARTICIPATION_CHANGED") return res.status(409).json({ error: "Your booking changed in the meantime. Refresh and try again." });
    throw err;
  }
});

// -------- 4a. Give the stall back --------

/** Lets go of a stall that is not paid for. The application stays approved, so they can choose another one. */
router.delete("/:id/stall", exhibitorStallReservationRateLimit, async (req, res) => {
  const participation = await findOwnParticipation(req.user!, req.params.id);
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  if (participation.status === "confirmed") {
    return res.status(409).json({ error: "Your stall is confirmed. Ask for a refund or contact the organizer to give it back." });
  }
  if (participation.status === "payment_pending" && (await closeOpenStallPayment(participation.id)) === "money_may_be_in") {
    return res.status(409).json({ error: MONEY_MAY_BE_IN, code: "PAYMENT_BEING_CHECKED" });
  }
  const releasedId = await prisma.$transaction(async (tx) => {
    if (!(await lockAndCheckExhibitorManage(tx, req.user!.id, participation.exhibitorBusinessId, req.user!.platformRole === "super_admin"))) return null;
    const own = await tx.stall.findFirst({ where: { exhibitionExhibitorId: participation.id, status: "reserved", exhibitionExhibitor: { status: "stall_reserved" } }, select: { id: true } });
    if (!own) return undefined;
    await lockStallForUpdate(tx, own.id);
    const back = await tx.stall.updateMany({
      where: { id: own.id, status: "reserved", exhibitionExhibitorId: participation.id },
      data: { status: "available", exhibitionExhibitorId: null, reservedAt: null },
    });
    if (back.count !== 1) return undefined;
    const reopened = await tx.exhibitionExhibitor.updateMany({ where: { id: participation.id, status: "stall_reserved" }, data: { status: "approved" } });
    if (reopened.count !== 1) throw new Error("PARTICIPATION_RELEASE_RACE");
    return own.id;
  });
  if (releasedId === null) return res.status(404).json({ error: "Participation not found" });
  if (releasedId === undefined) return res.status(409).json({ error: "You are not holding a stall any more. Refresh to see your booking." });
  await auditStallReleased(req.user!.id, releasedId, { exhibitionId: participation.exhibitionId, participationId: participation.id });
  await offerFreedStalls(participation.exhibitionId);
  return res.json({ released: true });
});

// -------- 4b. Stall waitlist --------
//
// An approved exhibitor can queue for a stall someone else has reserved or is holding. When it frees up they are
// offered it as a 24-hour hold (lib/stallWaitlist.ts). Joining needs the same booking eligibility as reserving,
// because the offer will hold inventory for them.

async function findOwnParticipation(user: NonNullable<Parameters<typeof exhibitorBusinessIdsWithPermission>[0]>, participationId: string) {
  const businessIds = await exhibitorBusinessIdsWithPermission(user, "exhibitionExhibitor:manage");
  if (!businessIds.length) return null;
  return prisma.exhibitionExhibitor.findFirst({
    where: { id: participationId, exhibitorBusinessId: { in: businessIds }, exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] } },
    include: { exhibition: { select: stallBookingClosedSelect } },
  });
}

router.get("/:id/waitlist", async (req, res) => {
  const participation = await findOwnParticipation(req.user!, req.params.id);
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  // Settle any offers first so the answer reflects the stall's real state.
  await releaseExpiredReservations(participation.exhibitionId);
  return res.json({ waitlist: await listStallWaitlist(participation.id) });
});

const waitlistJoinSchema = z.object({ stallId: z.string().trim().min(1).max(128) }).strict();

router.post("/:id/waitlist", exhibitorParticipationMutationRateLimit, async (req, res) => {
  const participation = await findOwnParticipation(req.user!, req.params.id);
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  const parsed = waitlistJoinSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const closed = stallBookingClosed(participation.exhibition);
  if (closed) return res.status(409).json({ error: closed, code: "EVENT_OVER" });

  const eligibility = await getBookingEligibility(participation.exhibitorBusinessId);
  if (!eligibility.eligible) return res.status(403).json(bookingBlockedBody(eligibility));

  await releaseExpiredReservations(participation.exhibitionId);
  const result = await joinStallWaitlist(participation, parsed.data.stallId);
  switch (result.kind) {
    case "joined":
      return res.status(201).json({ joined: true, position: result.position });
    case "stall_not_found":
      return res.status(404).json({ error: "Stall not found" });
    case "not_approved":
      return res.status(400).json({ error: "Your application must be approved before joining a waitlist." });
    case "own_stall":
      return res.status(409).json({ error: "This is already your stall." });
    case "available_now":
      return res.status(409).json({ error: "This stall is available now. Reserve it instead of waiting.", code: "STALL_AVAILABLE_NOW" });
    case "limit_reached":
      return res.status(409).json({ error: `You can wait for at most ${MAX_WAITLIST_ENTRIES} stalls at a time. Leave one to join another.` });
  }
});

router.delete("/:id/waitlist/:stallId", exhibitorParticipationMutationRateLimit, async (req, res) => {
  const participation = await findOwnParticipation(req.user!, req.params.id);
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  await leaveStallWaitlist(participation.id, req.params.stallId);
  // If an offer was dropped the next in line can be offered it right away.
  await processStallWaitlist(participation.exhibitionId).catch((error) => console.error("Stall waitlist processing failed", error));
  return res.status(204).end();
});

// -------- 5b. View the exhibition's published floor plan --------
//
// Phase 29 (FP-04) — the visual floor-plan map (FP-03) was previously only
// reachable via the PUBLIC endpoint (GET /api/public/exhibitions/:id/floor-
// plan), which requires the exhibition to be status:{live,completed} and
// visibility:public. That's the right gate for anonymous visitors, but wrong
// for an approved exhibitor's own onboarding flow: an organizer could
// un-list an exhibition from public discovery while still running exhibitor
async function getAuthorizedPublishedFloorPlans(
  user: NonNullable<Parameters<typeof withExhibitorReadPermission>[0]>,
  participationId: string,
): Promise<Awaited<ReturnType<typeof getPublishedFloorPlans>> | null> {
  // First authorize the participation before triggering lazy expiry maintenance.
  // The result is only an exhibition ID; no private floor-plan data is read here.
  const exhibitionId = await withExhibitorReadPermission(
    user,
    "exhibitionExhibitor:view",
    async (tx, businessIds) => {
      if (!businessIds.length) return null;
      const participation = await tx.exhibitionExhibitor.findFirst({
        where: {
          id: participationId,
          exhibitorBusinessId: { in: businessIds },
          exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] },
        },
        select: { exhibitionId: true },
      });
      return participation?.exhibitionId ?? null;
    },
  );
  if (!exhibitionId) return null;

  // Lazy expiry uses its own short transactions and stall locks. After it
  // completes, re-authorize and keep the exhibitor business lock held for
  // every published-plan/object/stall read so membership changes cannot race
  // the response data.
  await releaseExpiredReservations(exhibitionId);

  return withExhibitorReadPermission(
    user,
    "exhibitionExhibitor:view",
    async (tx, businessIds) => {
      if (!businessIds.length) return null;
      const participation = await tx.exhibitionExhibitor.findFirst({
        where: {
          id: participationId,
          exhibitorBusinessId: { in: businessIds },
          exhibitionId,
          exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] },
        },
        select: { id: true },
      });
      if (!participation) return null;
      return getPublishedFloorPlans(exhibitionId, tx, participation.id);
    },
  );
}

// onboarding, and the exhibitor's access to their own approved
// participation's floor plan shouldn't depend on public-visibility rules
// designed for anonymous browsing.
//
// Same ownership check as every other route in this file — 404-not-403, no
// enumeration signal — but deliberately does NOT require
// participation.status === "approved" the way POST /:id/stall does: viewing
// the map is harmless regardless of where the participation currently sits
// in its lifecycle (applied/approved/stall_reserved/payment_pending/
// confirmed can all reasonably want to see it); only the mutating
// stall-selection action requires approval.
router.get("/:id/floor-plan", async (req, res) => {
  const floorPlans = await getAuthorizedPublishedFloorPlans(req.user!, req.params.id);
  if (floorPlans === null) return res.status(404).json({ error: "Participation not found" });
  const floorPlan = floorPlans[0] ?? null;
  if (!floorPlan) return res.status(404).json({ error: "No published floor plan" });
  return res.json({ floorPlan });
});

// All halls' published plans, for the multi-hall stall picker. Same authorization rules.
router.get("/:id/floor-plans", async (req, res) => {
  const floorPlans = await getAuthorizedPublishedFloorPlans(req.user!, req.params.id);
  if (floorPlans === null) return res.status(404).json({ error: "Participation not found" });
  return res.json({ floorPlans });
});

// The stalls this exhibitor can take, as a list: the ones held for them first, then cheapest first. Not the public
// list, which is empty for an event that is not public and leaves out what is held for them.
router.get("/:id/stalls", async (req, res) => {
  const participation = await findOwnParticipation(req.user!, req.params.id);
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  await releaseExpiredReservations(participation.exhibitionId);
  const now = new Date();
  const [rows, places] = await Promise.all([
    prisma.stall.findMany({
      where: { exhibitionId: participation.exhibitionId, status: "available", OR: [{ heldForId: null }, { heldUntil: { lte: now } }, { heldForId: participation.id }] },
      select: { id: true, code: true, stallType: true, size: true, zone: true, features: true, note: true, price: true, heldForId: true, heldUntil: true },
    }),
    prisma.floorPlanObject.findMany({
      where: { floorPlan: { exhibitionId: participation.exhibitionId, status: "published" } },
      select: { stallId: true, floorPlan: { select: { hall: { select: { name: true } } } } },
    }),
  ]);
  const hallOf = new Map(places.map((place) => [place.stallId, place.floorPlan.hall.name]));
  const manyHalls = new Set(hallOf.values()).size > 1;
  const stalls = rows
    .map(({ heldForId, heldUntil, ...stall }) => ({
      ...stall,
      price: Number(stall.price),
      hall: manyHalls ? hallOf.get(stall.id) ?? null : null,
      heldForYou: heldForId === participation.id && !canReserveDespiteHold({ heldForId, heldUntil }, "", now),
    }))
    .sort((a, b) => Number(b.heldForYou) - Number(a.heldForYou) || a.price - b.price || compareStallCodes(a.code, b.code));
  return res.json({ stalls });
});

// -------- Booth design (how the stall looks in the 3D hall, see lib/boothDesign.ts) --------

router.get("/:id/booth-design", async (req, res) => {
  const found = await withExhibitorReadPermission(req.user!, "exhibitionExhibitor:view", async (tx, businessIds) =>
    businessIds.length
      ? tx.exhibitionExhibitor.findFirst({
          where: { id: req.params.id, exhibitorBusinessId: { in: businessIds }, exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] } },
          select: { boothDesign: { select: boothDesignSelect }, business: { select: { companyName: true, logoUrl: true, brandPrimaryColor: true, brandSecondaryColor: true } } },
        })
      : null,
  );
  if (!found) return res.status(404).json({ error: "Participation not found" });
  res.json({ boothDesign: boothDesignView(found.boothDesign), company: found.business });
});

/** A booking whose design the caller may change; checked again under the business lock before anything is written. */
async function findDesignableBooking(user: Parameters<typeof exhibitorBusinessIdsWithPermission>[0], participationId: string) {
  const businessIds = await exhibitorBusinessIdsWithPermission(user, "exhibitionExhibitor:manage");
  if (!businessIds.length) return null;
  return prisma.exhibitionExhibitor.findFirst({
    where: { id: participationId, exhibitorBusinessId: { in: businessIds }, exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] } },
    select: { id: true, exhibitionId: true, exhibitorBusinessId: true, exhibition: { select: { endDate: true, event: { select: { endDate: true } } } } },
  });
}

/** Sends a design (or a changed one) to the organizer. The approved one stays in the hall until they decide. */
router.put("/:id/booth-design", exhibitorParticipationMutationRateLimit, async (req, res) => {
  const parsed = boothDesignSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const booking = await findDesignableBooking(req.user!, req.params.id);
  if (!booking) return res.status(404).json({ error: "Participation not found" });
  if (eventIsOver(booking.exhibition)) return res.status(409).json({ error: "This event is over, so its hall can no longer be changed." });

  const result = await prisma.$transaction(async (tx) => {
    if (!(await lockAndCheckExhibitorManage(tx, req.user!.id, booking.exhibitorBusinessId, req.user!.platformRole === "super_admin"))) return { kind: "forbidden" as const };
    // The organizer's decision takes the same row lock, so the two never cross.
    await tx.$queryRaw`SELECT "id" FROM "exhibition_exhibitors" WHERE "id" = ${booking.id} FOR UPDATE`;
    const current = await tx.exhibitionExhibitor.findUnique({ where: { id: booking.id }, select: { status: true, boothDesign: { select: { status: true, design: true } } } });
    if (!current) return { kind: "forbidden" as const };
    if (current.status !== "confirmed") return { kind: "not_confirmed" as const };
    const saved = await tx.boothDesign.upsert({
      where: { participationId: booking.id },
      create: { participationId: booking.id, design: parsed.data },
      update: { design: parsed.data, status: "pending", version: { increment: 1 }, submittedAt: new Date(), reviewNote: null, reviewedAt: null },
      select: boothDesignSelect,
    });
    // One that is already waiting was already announced.
    const announced = current.boothDesign?.status === "pending" && current.boothDesign.design !== null;
    if (!announced) await enqueueBoothDesignSubmitted(tx, booking.id, saved.version, req.user!.id);
    return { kind: "saved" as const, saved };
  });
  if (result.kind === "forbidden") return res.status(404).json({ error: "Participation not found" });
  if (result.kind === "not_confirmed") return res.status(409).json({ error: "You can design your booth once your stall booking is confirmed." });
  await logAudit({ actorUserId: req.user!.id, action: "booth_design.submitted", entityType: "ExhibitionExhibitor", entityId: booking.id, metadata: { exhibitionId: booking.exhibitionId, version: result.saved.version } });
  res.json({ boothDesign: boothDesignView(result.saved) });
});

/** Back to a plain stall, at once: taking a design away needs nobody's approval. */
router.delete("/:id/booth-design", exhibitorParticipationMutationRateLimit, async (req, res) => {
  const booking = await findDesignableBooking(req.user!, req.params.id);
  if (!booking) return res.status(404).json({ error: "Participation not found" });
  const removed = await prisma.$transaction(async (tx) => {
    if (!(await lockAndCheckExhibitorManage(tx, req.user!.id, booking.exhibitorBusinessId, req.user!.platformRole === "super_admin"))) return null;
    await tx.$queryRaw`SELECT "id" FROM "exhibition_exhibitors" WHERE "id" = ${booking.id} FOR UPDATE`;
    // The row stays for its version: a design sent later must not look like the one the organizer has open now.
    return tx.boothDesign.updateMany({
      where: { participationId: booking.id, design: { not: Prisma.DbNull } },
      data: { design: Prisma.DbNull, approvedDesign: Prisma.DbNull, status: "pending", reviewNote: null, reviewedAt: null },
    });
  });
  if (!removed) return res.status(404).json({ error: "Participation not found" });
  if (removed.count > 0) await logAudit({ actorUserId: req.user!.id, action: "booth_design.removed", entityType: "ExhibitionExhibitor", entityId: booking.id, metadata: { exhibitionId: booking.exhibitionId } });
  res.json({ boothDesign: null });
});

const addOnListSchema = z.array(z.object({
  addOnId: z.string().uuid(),
  quantity: z.number().int().min(1).max(50),
}).strict()).max(50);
const initiateStallPaymentSchema = z.object({
  addOns: addOnListSchema.default([]),
  /** An organizer promo code for this event; checked and priced on the server. */
  promoCode: z.string().trim().max(40).optional(),
  /** Pay the deposit now and the rest on the organizer's dates. */
  plan: z.boolean().default(false),
}).strict().refine((body) => !body.plan || !body.promoCode, "A promo code can't be used with a payment plan. Remove the code or pay the full price now.");

type StallAddOnSelection = z.infer<typeof initiateStallPaymentSchema>["addOns"][number];
type StallBookingAddOnSnapshot = {
  exhibitionAddOnId: string | null;
  name: string;
  description: string | null;
  unitPrice: Prisma.Decimal;
  quantity: number;
  lineTotal: Prisma.Decimal;
};

function resolveStallBookingAddOnSnapshots(
  addOns: Array<{
    id: string; name: string; description: string | null; price: Prisma.Decimal;
    maxQuantityPerBooking: number; availableFrom: Date | null; availableUntil: Date | null;
    status: "active" | "inactive"; archivedAt: Date | null;
  }>,
  selections: StallAddOnSelection[],
  now: Date,
): StallBookingAddOnSnapshot[] | null {
  if (addOns.length !== selections.length) return null;
  const byId = new Map(addOns.map((item) => [item.id, item]));
  const snapshots: StallBookingAddOnSnapshot[] = [];
  for (const selection of selections) {
    const item = byId.get(selection.addOnId);
    if (!item || item.status !== "active" || item.archivedAt !== null ||
      (item.availableFrom !== null && item.availableFrom > now) ||
      (item.availableUntil !== null && item.availableUntil < now) ||
      selection.quantity > item.maxQuantityPerBooking) return null;
    const lineTotal = item.price.mul(selection.quantity);
    if (lineTotal.greaterThan("99999999.99")) return null;
    snapshots.push({
      exhibitionAddOnId: item.id, name: item.name, description: item.description,
      unitPrice: item.price, quantity: selection.quantity, lineTotal,
    });
  }
  return snapshots;
}

function sameStallBookingAddOnSnapshots(
  left: StallBookingAddOnSnapshot[] | null,
  right: StallBookingAddOnSnapshot[] | null,
): boolean {
  if (!left || !right || left.length !== right.length) return false;
  return left.every((item, index) => {
    const other = right[index];
    return item.exhibitionAddOnId === other.exhibitionAddOnId && item.name === other.name &&
      item.description === other.description && item.unitPrice.toString() === other.unitPrice.toString() &&
      item.quantity === other.quantity && item.lineTotal.toString() === other.lineTotal.toString();
  });
}

router.get("/:id/add-ons", async (req, res) => {
  const addOns = await withExhibitorReadPermission(
    req.user!, "exhibitionExhibitor:manage",
    async (tx, businessIds) => {
      if (businessIds.length === 0) return null;
      const participation = await tx.exhibitionExhibitor.findFirst({
        where: { id: req.params.id, exhibitorBusinessId: { in: businessIds }, status: "stall_reserved",
          exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] } },
        select: { exhibitionId: true },
      });
      if (!participation) return null;
      const now = new Date();
      return tx.exhibitionAddOn.findMany({
        where: { exhibitionId: participation.exhibitionId, status: "active", archivedAt: null,
          AND: [
            { OR: [{ availableFrom: null }, { availableFrom: { lte: now } }] },
            { OR: [{ availableUntil: null }, { availableUntil: { gte: now } }] },
          ] },
        select: { id: true, name: true, description: true, price: true, maxQuantityPerBooking: true,
          availableFrom: true, availableUntil: true, sortOrder: true },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      });
    },
  );
  if (addOns === null) return res.status(404).json({ error: "Participation not found" });
  return res.json({ addOns });
});

// -------- 6. Initiate or retry payment for the reserved stall --------
//
// Creates a real gateway order (Payment status "created") and a StallBooking
// linked to it. Nothing here ever marks the payment paid — that only ever
// happens via a verified checkout signature (POST /api/payments/:id/verify)
// or the gateway's webhook (POST /api/webhooks/payments/:provider), both of
// which route through the same applyPaymentOutcome transition.
//
// Retry-safe (Phase 21B): a participation stuck in "payment_pending" because
// its only payment attempt was never resolved (browser closed, network
// drop, no webhook ever arrived) previously had no way back — this endpoint
// only ever accepted "stall_reserved". It now also accepts "payment_pending"
// and inspects the most recent attempt before deciding what to do: an
// already-paid attempt is returned as-is (never duplicated), a still-fresh
// created/pending attempt is handed back unchanged (so a duplicate click or
// page reload resumes the same order instead of opening a second one), and
// only a stale (older than STALE_PAYMENT_ATTEMPT_MS) or already
// failed/cancelled attempt is retired — via the same applyPaymentOutcome
// transition a real gateway failure uses, never a bespoke status write —
// before a fresh attempt opens.
const STALE_PAYMENT_ATTEMPT_MS = 15 * 60 * 1000;

/** The payment plan a deposit starts, for the payment screen. Null when the whole price is paid now. */
async function planOfBooking(booking: { instalmentId: string | null }) {
  if (!booking.instalmentId) return null;
  const schedule = await prisma.stallPaymentSchedule.findFirst({ where: { instalments: { some: { id: booking.instalmentId } } }, select: STALL_SCHEDULE_SELECT });
  return schedule ? stallScheduleView(schedule, planToday(new Date())) : null;
}

router.post("/:id/payment", exhibitorPaymentMutationRateLimit, async (req, res) => {
  const parsedRequest = initiateStallPaymentSchema.safeParse(req.body ?? {});
  if (!parsedRequest.success) return res.status(400).json({ error: parsedRequest.error.issues[0].message });
  const addOnSelections = parsedRequest.data.addOns;
  if (new Set(addOnSelections.map((item) => item.addOnId)).size !== addOnSelections.length) {
    return res.status(400).json({ error: "Select each booking add-on only once and adjust its quantity instead." });
  }
  const businessIds = await exhibitorBusinessIdsWithPermission(req.user!, "exhibitionExhibitor:manage");
  const participation = businessIds.length
    ? await prisma.exhibitionExhibitor.findFirst({
        where: { id: req.params.id, exhibitorBusinessId: { in: businessIds }, exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] } },
        include: { stalls: true, exhibition: { select: { ...stallBookingClosedSelect, organizerId: true, event: { select: { ...stallBookingClosedSelect.event.select, id: true, stallProcessingFeePaidBy: true } } } } },
      })
    : null;
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  // "confirmed" is accepted here too — not to allow a second payment (the
  // already-paid check below returns immediately for that case), but so a
  // client that calls this endpoint again after a successful payment (a
  // stale UI, a duplicate click that lands after the success response was
  // already handled) gets back the real current state instead of a
  // confusing 400 for a stall it actually already has.
  if (!["stall_reserved", "payment_pending", "confirmed"].includes(participation.status)) {
    return res.status(400).json({ error: "Select and reserve a stall before starting payment" });
  }

  const stall = participation.stalls[0];
  if (!stall) return res.status(400).json({ error: "No reserved stall found for this participation" });

  // KYC gate (preflight) — before any payment record, booking, or provider
  // order exists, and before the resume branch below returns stored order
  // data. A participation that is already "confirmed" only replays its final
  // state (no new money movement), so it is not blocked. Re-checked under the
  // business lock inside the booking transaction further down.
  if (participation.status !== "confirmed") {
    const closed = stallBookingClosed(participation.exhibition);
    if (closed) return res.status(409).json({ error: closed, code: "EVENT_OVER" });
    const payEligibility = await getBookingEligibility(participation.exhibitorBusinessId);
    if (!payEligibility.eligible) {
      await auditBlockedBooking({
        actorUserId: req.user!.id,
        businessId: participation.exhibitorBusinessId,
        action: "stall_payment",
        participationId: participation.id,
        eligibility: payEligibility,
      });
      return res.status(403).json(bookingBlockedBody(payEligibility));
    }
  }

  // Later parts of a payment plan are paid on their own (below), and an agreement that ended is not this booking.
  const thisBooking = { exhibitionExhibitorId: participation.id, AND: [FIRST_STALL_BOOKING, LIVE_STALL_BOOKING] } satisfies Prisma.StallBookingWhereInput;
  const latestBooking = await prisma.stallBooking.findFirst({
    where: thisBooking,
    orderBy: { createdAt: "desc" },
    include: { payment: true, addOnItems: true, promoCode: { select: { code: true } }, instalment: { include: { schedule: true } } },
  });

  if (latestBooking?.payment) {
    // The preflight lookup above is only a hint. Paid and in-flight branches
    // return private payment/order data, so revalidate membership and re-read
    // the current participation and latest booking under the tenant lock.
    const resume = await prisma.$transaction(async (tx) => {
      const allowed = await lockAndCheckExhibitorManage(
        tx, req.user!.id, participation.exhibitorBusinessId, req.user!.platformRole === "super_admin"
      );
      if (!allowed) return { kind: "forbidden" as const };
      const currentParticipation = await tx.exhibitionExhibitor.findFirst({
        where: {
          id: participation.id,
          exhibitorBusinessId: participation.exhibitorBusinessId,
          status: { in: ["stall_reserved", "payment_pending", "confirmed"] },
          exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] },
        },
        include: { stalls: true },
      });
      if (!currentParticipation) return { kind: "not_found" as const };
      const currentBooking = await tx.stallBooking.findFirst({
        where: thisBooking,
        orderBy: { createdAt: "desc" },
        include: { payment: true, addOnItems: true },
      });
      const currentPayment = currentBooking?.payment;
      if (!currentBooking || !currentPayment || currentBooking.stallId !== currentParticipation.stalls[0]?.id) {
        return { kind: "continue" as const };
      }
      if (currentPayment.status === "paid") {
        return { kind: "paid" as const, booking: currentBooking, payment: currentPayment };
      }
      if (
        (currentPayment.status === "created" || currentPayment.status === "pending") &&
        Date.now() - currentPayment.createdAt.getTime() < STALE_PAYMENT_ATTEMPT_MS
      ) {
        return { kind: "pending" as const, booking: currentBooking, payment: currentPayment };
      }
      return { kind: "continue" as const };
    });
    if (resume.kind === "forbidden" || resume.kind === "not_found") {
      return res.status(404).json({ error: "Participation not found" });
    }
    if (resume.kind === "paid") {
      return res.status(200).json({ booking: buyerOrder(resume.booking), payment: buyerPayment(resume.payment), alreadyPaid: true });
    }
    if (resume.kind === "pending" && Number(resume.payment.amount) === 0) {
      return res.status(200).json({ booking: buyerOrder(resume.booking), payment: buyerPayment(resume.payment), order: null, free: true });
    }
    if (resume.kind === "pending") {
      // Hand back the attempt's open provider order so the exhibitor can carry on paying.
      // Reusing an existing order never creates a new one; an attempt whose order is still
      // being opened by a concurrent request has none yet, and the client asks to retry.
      if (resume.payment.providerOrderId) {
        const opened = await createProviderOrderForPayment({ paymentId: resume.payment.id });
        return res.status(200).json({ booking: buyerOrder(resume.booking), payment: buyerPayment(opened.payment), order: opened.order , plan: await planOfBooking(resume.booking) });
      }
      return res.status(200).json({ booking: buyerOrder(resume.booking), payment: buyerPayment(resume.payment), order: null });
    }
    // Stale/failed/cancelled attempts fall through to the normal transition
    // and fresh-attempt claim below. Only the preflight's stale marker is
    // used to decide whether stale cleanup is needed, never to return PII.
    if (latestBooking.payment.status === "created" || latestBooking.payment.status === "pending") {
      const ageMs = Date.now() - latestBooking.payment.createdAt.getTime();
      if (ageMs >= STALE_PAYMENT_ATTEMPT_MS) {
        await applyPaymentOutcome(latestBooking.payment.id, "cancelled");
      }
    }
  }

  // If the previous attempt is stale but still payment_pending, the exhibitor
  // is resuming an already-quoted booking. Carry its immutable snapshots into
  // the replacement attempt rather than silently dropping extras or repricing
  // them against an organizer's later edits.
  const preserveExistingAddOnSnapshots = participation.status === "payment_pending" && Boolean(latestBooking?.payment);
  const selectedAddOnIds = preserveExistingAddOnSnapshots ? [] : addOnSelections.map((item) => item.addOnId);
  const preflightAddOns = selectedAddOnIds.length
    ? await prisma.exhibitionAddOn.findMany({
        where: { id: { in: selectedAddOnIds }, exhibitionId: participation.exhibitionId },
      })
    : [];
  const preflightSnapshots = preserveExistingAddOnSnapshots
    ? (latestBooking?.addOnItems ?? []).map((item) => ({
        exhibitionAddOnId: item.exhibitionAddOnId,
        name: item.name,
        description: item.description,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        lineTotal: item.lineTotal,
      }))
    : resolveStallBookingAddOnSnapshots(preflightAddOns, addOnSelections, new Date());
  if (!preflightSnapshots) {
    return res.status(409).json({ error: "One or more selected add-ons are unavailable or exceed their quantity limit. Refresh and try again." });
  }
  const addOnSubtotal = preflightSnapshots.reduce((sum, item) => sum + Number(item.lineTotal), 0);
  const baseAmount = Number((Number(stall.price) + addOnSubtotal).toFixed(2));
  if (!Number.isFinite(baseAmount) || baseAmount > 99_999_999.99) {
    return res.status(400).json({ error: "The combined booking subtotal exceeds the supported amount limit." });
  }

  // A resumed attempt keeps the code its first attempt used, like its add-ons.
  const promoCodeInput = preserveExistingAddOnSnapshots ? latestBooking?.promoCode?.code : parsedRequest.data.promoCode;
  const promoEventId = participation.exhibition.event?.id;
  let preflightDiscount = 0;
  if (promoCodeInput) {
    if (!promoEventId) return res.status(409).json({ error: { code: "PROMO_NOT_FOUND", message: PROMO_MESSAGES.PROMO_NOT_FOUND } });
    try {
      ({ discountAmount: preflightDiscount } = await resolvePromoCode(prisma, {
        eventId: promoEventId, code: promoCodeInput, subtotal: baseAmount, now: new Date(), lock: false,
        buyer: { kind: "stalls", participationId: participation.id },
      }));
    } catch (error) {
      if (error instanceof PromoCodeError) return res.status(409).json({ error: { code: error.code, message: PROMO_MESSAGES[error.code] } });
      throw error;
    }
  }

  // With a plan only the deposit is paid now. An attempt that is carried on keeps the terms it started with.
  const carriedOn = preserveExistingAddOnSnapshots ? latestBooking?.instalment ?? null : null;
  let offer: StallPlanOffer | null = null;
  if (!carriedOn && parsedRequest.data.plan && !preserveExistingAddOnSnapshots) {
    offer = await getStallPlanOffer(prisma, participation.exhibitionId, baseAmount);
    if (!offer) return res.status(409).json({ error: "Paying in parts is not offered for this stall any more. You can pay the full price now.", code: "PLAN_NOT_OFFERED" });
  }
  const payNow = carriedOn ? Number(carriedOn.amount) : offer ? offer.parts[0].amount : baseAmount;

  // Persist the payment locally first. The database claim and booking below
  // must win before any provider order is created; otherwise concurrent stale
  // retries can create multiple external orders even though only one booking
  // attempt is allowed to win.
  let payment;
  try {
    ({ payment } = await createPaymentRecord({
      baseAmount: payNow,
      discountAmount: preflightDiscount,
      processingFeePaidBy: participation.exhibition.event?.stallProcessingFeePaidBy,
      organizerId: participation.exhibition.organizerId,
    }));
  } catch (error) {
    if (error instanceof PaymentAccountError) return res.status(409).json({ error: error.message, code: error.code });
    throw error;
  }

  // Phase 30 (FP-05): the transaction below returns a discriminated result
  // rather than throwing for its "someone else changed things underneath us"
  // outcomes — throwing inside prisma.$transaction rolls back the WHOLE
  // transaction, including expireStallIfEligible's own writes made earlier
  // in the SAME transaction. Returning normally lets the expiry release
  // commit while still skipping the payment_pending flip and booking
  // creation that follow it.
  const result = await prisma.$transaction(async (tx) => {
    const allowed = await lockAndCheckExhibitorManage(
      tx, req.user!.id, participation.exhibitorBusinessId, req.user!.platformRole === "super_admin"
    );
    if (!allowed) return { kind: "forbidden" as const };
    const lockedEligibility = await getBookingEligibility(participation.exhibitorBusinessId, tx);
    if (!lockedEligibility.eligible) return { kind: "kyc_blocked" as const, eligibility: lockedEligibility };
    // Lock the stall row before deciding whether this payment attempt may
    // start — the same lock POST /:id/stall takes on this same row. If a
    // reservation has quietly passed its 1-hour expiry right as payment is
    // being initiated, expire it here (never let a payment attempt begin
    // against an already-expired reservation) rather than proceeding and
    // relying on some other read to catch it later. See
    // stallReservationExpiry.ts for why the row lock — not just the status
    // check below — is what actually makes this race-safe.
    const locked = await lockStallForUpdate(tx, stall.id);
    // Released or changed for another one in another tab since this request read it: never open a payment for it.
    if (!locked || locked.status !== "reserved" || locked.exhibitionExhibitorId !== participation.id) return { kind: "stall_changed" as const };
    const expiry = await expireStallIfEligible(tx, locked);
    if (expiry.expired) return { kind: "expired" as const, hold: expiry.hold };

    const currentAddOns = selectedAddOnIds.length
      ? await tx.exhibitionAddOn.findMany({
          where: { id: { in: selectedAddOnIds }, exhibitionId: participation.exhibitionId },
        })
      : [];
    const currentSnapshots = preserveExistingAddOnSnapshots
      ? preflightSnapshots
      : resolveStallBookingAddOnSnapshots(currentAddOns, addOnSelections, new Date());
    if (!preserveExistingAddOnSnapshots && !sameStallBookingAddOnSnapshots(preflightSnapshots, currentSnapshots)) {
      return { kind: "addons_changed" as const };
    }

    // Recheck the code under its own lock so the last use goes to one buyer, and
    // make sure the price on the payment is still the price the code gives.
    let promo: Awaited<ReturnType<typeof resolvePromoCode>> | null = null;
    if (promoCodeInput && promoEventId) {
      try {
        promo = await resolvePromoCode(tx, {
          eventId: promoEventId, code: promoCodeInput, subtotal: baseAmount, now: new Date(),
          buyer: { kind: "stalls", participationId: participation.id },
        });
      } catch (error) {
        if (error instanceof PromoCodeError) return { kind: "promo_rejected" as const, code: error.code };
        throw error;
      }
      if (promo.discountAmount !== preflightDiscount) return { kind: "promo_rejected" as const, code: "PROMO_CHANGED" as const };
    }

    // Conditional update guards against a second concurrent retry request
    // that raced through the same stale-attempt branch above — only the
    // first request to reach here can actually flip the participation, so
    // at most one fresh payment attempt is ever created per stale attempt.
    const claimed = await tx.exhibitionExhibitor.updateMany({
      where: { id: participation.id, status: "stall_reserved" },
      data: { status: "payment_pending" },
    });
    if (claimed.count === 0) return { kind: "participation_changed" as const };

    let instalmentId = carriedOn?.id ?? null;
    if (!carriedOn) {
      // Terms they were shown before and never paid a deposit on are over.
      await endStallSchedules(tx, { participationId: participation.id, status: "PENDING" });
      if (offer) instalmentId = (await createStallSchedule(tx, { participationId: participation.id, stallId: stall.id, total: baseAmount, offer })).instalments[0].id;
    }

    const booking = await tx.stallBooking.create({
      data: {
        stallId: stall.id,
        exhibitionId: participation.exhibitionId,
        exhibitionExhibitorId: participation.id,
        buyerUserId: req.user!.id,
        amountPaid: instalmentId ? payNow : stall.price,
        instalmentId,
        paymentStatus: "created",
        paymentId: payment.id,
        promoCodeId: promo?.promo.id ?? null,
        discountAmount: promo?.discountAmount ?? 0,
        addOnItems: preflightSnapshots.length ? { create: currentSnapshots! } : undefined,
      },
      include: { addOnItems: true },
    });
    return { kind: "booked" as const, booking };
  });

  if (result.kind === "forbidden") {
    await applyPaymentOutcome(payment.id, "cancelled");
    return res.status(404).json({ error: "Participation not found" });
  }
  if (result.kind === "kyc_blocked") {
    await applyPaymentOutcome(payment.id, "cancelled");
    await auditBlockedBooking({
      actorUserId: req.user!.id,
      businessId: participation.exhibitorBusinessId,
      action: "stall_payment",
      participationId: participation.id,
      eligibility: result.eligibility,
    });
    return res.status(403).json(bookingBlockedBody(result.eligibility));
  }
  if (result.kind === "promo_rejected") {
    await applyPaymentOutcome(payment.id, "cancelled");
    return res.status(409).json({ error: { code: result.code, message: PROMO_MESSAGES[result.code] } });
  }
  if (result.kind === "addons_changed") {
    await applyPaymentOutcome(payment.id, "cancelled");
    return res.status(409).json({ error: "Booking add-on pricing or availability changed. Refresh your add-ons and try again." });
  }
  if (result.kind === "stall_changed") {
    await applyPaymentOutcome(payment.id, "cancelled");
    return res.status(409).json({ error: "Your stall changed in the meantime. Refresh to see your booking." });
  }
  if (result.kind === "expired") {
    // The stall was just released by the expiry check above (already
    // committed — this transaction returned normally) — retire this order
    // (never shown to any client) rather than leaving it orphaned pointing
    // at a stall this participation no longer holds.
    await applyPaymentOutcome(payment.id, "cancelled");
    await recordReservationExpiryAudit(participation.exhibitionId, stall.id, participation.id, result.hold);
    return res.status(409).json({ error: "Your reservation for this stall expired. Please select a stall again." });
  }
  if (result.kind === "participation_changed") {
    await applyPaymentOutcome(payment.id, "cancelled");
    const current = await prisma.stallBooking.findFirst({
      where: { exhibitionExhibitorId: participation.id },
      orderBy: { createdAt: "desc" },
      include: { payment: true },
    });
    return res.status(409).json({
      error: "A payment attempt for this participation was already started. Please refresh and try again.",
      booking: buyerOrder(current),
    });
  }
  // Nothing to pay (a free stall, or a code for the whole price): no gateway. They still see the terms and confirm.
  if (Number(payment.amount) === 0) {
    return res.status(201).json({ booking: result.booking, payment: buyerPayment(payment), order: null, free: true });
  }
  // Only the request that successfully claimed payment_pending and
  // created the booking may open an external provider order. Losing concurrent
  // requests are cancelled above without ever creating a provider-side order.
  try {
    const opened = await createProviderOrderForPayment({
      paymentId: payment.id,
      notes: { exhibitionExhibitorId: participation.id, stallId: stall.id, buyerUserId: req.user!.id },
    });
    res.status(201).json({ booking: result.booking, payment: buyerPayment(opened.payment), order: opened.order , plan: await planOfBooking(result.booking) });
  } catch {
    const currentPayment = await prisma.payment.findUnique({ where: { id: payment.id } });
    if (currentPayment?.status === "failed") {
      await applyPaymentOutcome(payment.id, "failed");
      return res.status(502).json({
        error: "Unable to initialize the payment order. Your stall reservation is available for another attempt.",
      });
    }
    // The provider may have created an order while persistence of its response
    // failed. Do not mark this attempt failed or release inventory: reconcile
    // it from the provider before allowing a second order.
    return res.status(503).json({
      error: "Payment order initialization is being reconciled. Please retry shortly.",
      paymentId: payment.id,
    });
  }
});

// -------- 7. Paying in parts --------

const paymentOptionsQuery = z.object({
  addOns: z.string().max(4000).optional().transform((value) => (value ? value.split(",") : []).map((pair) => {
    const [addOnId, quantity] = pair.split(":");
    return { addOnId, quantity: Number(quantity) };
  })).pipe(addOnListSchema),
});

/** The payment plan an exhibitor may choose for the stall they hold and the extras they picked. Null when there is none. */
router.get("/:id/payment-plan", async (req, res) => {
  const parsed = paymentOptionsQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const participation = await findOwnParticipation(req.user!, req.params.id);
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  const stall = await prisma.stall.findFirst({ where: { exhibitionExhibitorId: participation.id, status: "reserved" }, select: { price: true } });
  if (!stall) return res.json({ plan: null });
  const ids = parsed.data.addOns.map((item) => item.addOnId);
  const addOns = ids.length ? await prisma.exhibitionAddOn.findMany({ where: { id: { in: ids }, exhibitionId: participation.exhibitionId } }) : [];
  const extras = resolveStallBookingAddOnSnapshots(addOns, parsed.data.addOns, new Date());
  if (!extras) return res.status(409).json({ error: "One or more selected add-ons are unavailable or exceed their quantity limit. Refresh and try again." });
  const total = Number((Number(stall.price) + extras.reduce((sum, item) => sum + Number(item.lineTotal), 0)).toFixed(2));
  const offer = await getStallPlanOffer(prisma, participation.exhibitionId, total);
  res.json({ plan: offer ? { total, ...offer } : null });
});

/**
 * Pays the next part of a payment plan. One checkout at a time: asking again hands back the one that is open. Nothing
 * here marks a part as paid; that is the verified outcome's job (paymentService.ts), like every other payment.
 */
router.post("/:id/instalments/:instalmentId/payment", exhibitorPaymentMutationRateLimit, async (req, res) => {
  const participation = await findOwnParticipation(req.user!, req.params.id);
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  const closed = stallBookingClosed(participation.exhibition);
  if (closed) return res.status(409).json({ error: closed, code: "EVENT_OVER" });
  const part = await prisma.stallInstalment.findFirst({
    where: { id: req.params.instalmentId, number: { gt: 0 }, schedule: { is: { participationId: participation.id } } },
    include: { schedule: true },
  });
  if (!part) return res.status(404).json({ error: "Payment not found" });

  const ENDED = "This payment plan has ended. Refresh to see your booking.";
  /** Null when this part can be paid now. */
  const blocked = async (tx: Prisma.TransactionClient, now: { status: string; schedule: { id: string; status: string } }): Promise<{ status: number; error: string } | null> => {
    if (now.status === "PAID") return { status: 409, error: "This part is already paid." };
    if (now.status !== "DUE" || now.schedule.status !== "ACTIVE") return { status: 409, error: ENDED };
    const earlier = await tx.stallInstalment.findFirst({ where: { scheduleId: part.scheduleId, status: "DUE", number: { lt: part.number } }, select: { id: true } });
    if (earlier) return { status: 409, error: "Pay the earlier part first." };
    if (await planHasOpenRefund(tx, part.scheduleId)) return { status: 409, error: "A refund for this stall is being decided, so nothing more can be paid until that is done." };
    return null;
  };
  const early = await blocked(prisma, part);
  if (early) return res.status(early.status).json({ error: early.error });

  const answerWith = async (bookingId: string, paymentId: string, status: number) => {
    const opened = await createProviderOrderForPayment({ paymentId, notes: { exhibitionExhibitorId: participation.id, stallInstalmentId: part.id, buyerUserId: req.user!.id } });
    const booking = await prisma.stallBooking.findUniqueOrThrow({ where: { id: bookingId } });
    return res.status(status).json({ booking, payment: buyerPayment(opened.payment), order: opened.order });
  };

  const latest = await prisma.stallBooking.findFirst({ where: { instalmentId: part.id }, orderBy: { createdAt: "desc" }, include: { payment: true } });
  let retire: string | null = null;
  if (latest?.payment && (latest.payment.status === "created" || latest.payment.status === "pending")) {
    // The checkout that is open belongs to whoever opened it: only they can confirm it. Another team member starts their own.
    if (latest.payment.providerOrderId && latest.buyerUserId === req.user!.id) return answerWith(latest.id, latest.payment.id, 200);
    if (Date.now() - latest.payment.createdAt.getTime() < STALE_PAYMENT_ATTEMPT_MS) return res.status(409).json({ error: "This payment is already being made. Wait a few minutes, then refresh." });
    retire = latest.payment.id;
  }
  if (retire) await applyPaymentOutcome(retire, "cancelled");

  const seller = await prisma.exhibition.findUniqueOrThrow({ where: { id: participation.exhibitionId }, select: { organizerId: true, event: { select: { stallProcessingFeePaidBy: true } } } });
  let payment;
  try {
    ({ payment } = await createPaymentRecord({ baseAmount: Number(part.amount), processingFeePaidBy: seller.event?.stallProcessingFeePaidBy, organizerId: seller.organizerId }));
  } catch (error) {
    if (error instanceof PaymentAccountError) return res.status(409).json({ error: error.message, code: error.code });
    throw error;
  }
  const result = await prisma.$transaction(async (tx) => {
    if (!(await lockAndCheckExhibitorManage(tx, req.user!.id, participation.exhibitorBusinessId, req.user!.platformRole === "super_admin"))) return { status: 404, error: "Participation not found" };
    const stall = await lockStallForUpdate(tx, part.schedule.stallId);
    const now = await lockSchedule(tx, part.id);
    if (!now || !stall || stall.status !== "sold" || stall.exhibitionExhibitorId !== participation.id) return { status: 409, error: ENDED };
    const problem = await blocked(tx, now);
    if (problem) return problem;
    const open = await tx.stallBooking.findFirst({ where: { instalmentId: part.id, payment: { is: { status: { in: ["created", "pending"] } } } }, select: { id: true } });
    if (open) return { status: 409, error: "This payment is already being made. Refresh to see it." };
    return {
      booking: await tx.stallBooking.create({
        data: {
          stallId: stall.id, exhibitionId: participation.exhibitionId, exhibitionExhibitorId: participation.id, buyerUserId: req.user!.id,
          amountPaid: part.amount, paymentStatus: "created", paymentId: payment.id, instalmentId: part.id,
        },
      }),
    };
  });
  if ("error" in result) {
    await applyPaymentOutcome(payment.id, "cancelled");
    return res.status(result.status!).json({ error: result.error });
  }
  try {
    return await answerWith(result.booking.id, payment.id, 201);
  } catch {
    // As with a first payment: a definite failure can be tried again, an unclear one waits for the gateway's word.
    const current = await prisma.payment.findUnique({ where: { id: payment.id }, select: { status: true } });
    if (current?.status === "failed") {
      await applyPaymentOutcome(payment.id, "failed");
      return res.status(502).json({ error: "The payment page could not be opened. Please try again." });
    }
    return res.status(503).json({ error: "The payment page is being prepared. Please try again shortly.", paymentId: payment.id });
  }
});

// Confirms a booking with nothing to pay. Settled exactly like a verified payment, so the stall must still be theirs.
router.post("/:id/confirm-free", exhibitorPaymentMutationRateLimit, async (req, res) => {
  const participation = await findOwnParticipation(req.user!, req.params.id);
  if (!participation) return res.status(404).json({ error: "Participation not found" });
  if (participation.status === "confirmed") return res.json({ confirmed: true });
  const closed = stallBookingClosed(participation.exhibition);
  if (closed) return res.status(409).json({ error: closed, code: "EVENT_OVER" });
  const eligibility = await getBookingEligibility(participation.exhibitorBusinessId);
  if (!eligibility.eligible) return res.status(403).json(bookingBlockedBody(eligibility));
  const booking = await prisma.stallBooking.findFirst({ where: { exhibitionExhibitorId: participation.id, AND: [FIRST_STALL_BOOKING] }, orderBy: { createdAt: "desc" }, include: { payment: true } });
  const payment = booking?.payment;
  if (participation.status !== "payment_pending" || !payment || Number(payment.amount) !== 0) {
    return res.status(409).json({ error: "There is no free booking to confirm. Refresh to see your booking." });
  }
  const settled = await applyPaymentOutcome(payment.id, "paid", { providerPaymentId: `free_${payment.id}` });
  const confirmed = await prisma.exhibitionExhibitor.findUnique({ where: { id: participation.id }, select: { status: true } });
  if (confirmed?.status !== "confirmed") return res.status(409).json({ error: "Your stall changed in the meantime. Refresh to see your booking." });
  if (settled.applied) {
    await logAudit({ actorUserId: req.user!.id, action: "stall.free_booking_confirmed", entityType: "StallBooking", entityId: booking!.id, metadata: { participationId: participation.id, exhibitionId: participation.exhibitionId, stallId: booking!.stallId } });
  }
  return res.json({ confirmed: true });
});

// What an exhibitor may see of its own stall bookings. The stall row is the live one: after a cancelled booking
// it can belong to another exhibitor or carry the organizer's hold for one, so only its descriptive fields are
// returned. The payment omits the organizer's settlement split and the raw gateway response.
const EXHIBITOR_BOOKING_SELECT = {
  id: true,
  stallId: true,
  exhibitionId: true,
  buyerUserId: true,
  buyerName: true,
  buyerEmail: true,
  amountPaid: true,
  paymentStatus: true,
  paymentId: true,
  exhibitionExhibitorId: true,
  discountAmount: true,
  createdAt: true,
  updatedAt: true,
  instalment: { select: { number: true, schedule: { select: { _count: { select: { instalments: true } } } } } },
  payment: { select: { id: true, amount: true, baseAmount: true, currency: true, gateway: true, gatewayRefId: true, provider: true, status: true, refundedAmount: true, failureReason: true, createdAt: true, updatedAt: true } },
  stall: { select: { id: true, code: true, stallType: true, size: true, zone: true, price: true } },
  addOnItems: { select: { id: true, exhibitionAddOnId: true, name: true, description: true, unitPrice: true, quantity: true, lineTotal: true, createdAt: true } },
} satisfies Prisma.StallBookingSelect;

// -------- 9. Stall payments across ALL of the caller's own participations --------
//
// Phase 21B (P0-2 fix): the exhibitor "Sales" page previously read
// organizer-scoped booking endpoints and always saw an empty/zero result
// for a pure exhibitor account. This is the smallest secure endpoint that
// actually answers "what has my exhibitor business paid for stalls" —
// scoped by exhibitorBusinessIdsWithPermission exactly like every other
// route in this file, never by organizer membership. Must be declared
// before the "/:id/payments" route below so "/payments" (one segment)
// isn't shadowed by it (it isn't — Express only matches "/:id/payments" for
// a two-segment path — but the more specific static route is kept first for
// clarity).
router.get("/payments", async (req, res) => {
  const canReadPayments = isPlatformAdmin(req.user!) ||
    (await exhibitorBusinessIdsWithPermission(req.user!, "exhibitorPayment:view")).length > 0;
  if (!canReadPayments) {
    return res.status(403).json({ error: "Exhibitor payment access is restricted to owners and admins" });
  }
  const only = await requestedBusiness(req, "exhibitorPayment:view");
  if (only === "forbidden") return res.status(403).json({ error: "Exhibitor payment access is restricted to owners and admins" });
  const bookings = await withExhibitorReadPermission(
    req.user!,
    "exhibitorPayment:view",
    async (tx, authorizedIds) => {
      const businessIds = narrowTo(authorizedIds, only);
      return businessIds.length
        ? await tx.stallBooking.findMany({
            where: { exhibitionExhibitor: { exhibitorBusinessId: { in: businessIds } } },
            select: { ...EXHIBITOR_BOOKING_SELECT, exhibition: { select: { id: true, name: true, city: true, venue: true, startDate: true, endDate: true, status: true } } },
            orderBy: { createdAt: "desc" },
          })
        : [];
    },
  );
  // StallBooking.amountPaid is populated at reservation/payment-initiation
  // time. Financial KPIs must use authoritative Payment state and refunds.
  const summary = buildExhibitorStallFinancialSummary(bookings.map((booking) => ({
    amountPaid: booking.amountPaid,
    paymentStatus: booking.paymentStatus,
    payment: booking.payment ? {
      amount: booking.payment.amount,
      status: booking.payment.status,
      refundedAmount: booking.payment.refundedAmount,
    } : null,
  })));
  res.json({ bookings, summary });
});

// -------- 10. Payment history for a participation --------

router.get("/:id/payments", async (req, res) => {
  const result = await withExhibitorReadPermission(
    req.user!,
    "exhibitorPayment:view",
    async (tx, businessIds) => {
      if (businessIds.length === 0) return null;
      const participation = await tx.exhibitionExhibitor.findFirst({
        where: {
          id: req.params.id,
          exhibitorBusinessId: { in: businessIds },
          exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] },
        },
        select: { id: true },
      });
      if (!participation) return null;
      return tx.stallBooking.findMany({
        where: { exhibitionExhibitorId: participation.id },
        select: EXHIBITOR_BOOKING_SELECT,
        orderBy: { createdAt: "desc" },
      });
    },
  );
  if (result === null) return res.status(404).json({ error: "Participation not found" });
  res.json({ bookings: result });
});

// -------- 11. Paid-booking documents: entry pass + invoice --------

// A participation outside the caller's businesses, an archived event, and one that simply does
// not exist all read as 404, so these endpoints cannot be used to probe other exhibitors' bookings.
async function findPaidStallBooking(
  tx: Prisma.TransactionClient,
  participationId: string,
  businessIds: string[],
  allowedPaymentStatuses: string[],
  which: Prisma.StallBookingWhereInput = {},
) {
  if (businessIds.length === 0) return null;
  const participation = await tx.exhibitionExhibitor.findFirst({
    where: {
      id: participationId,
      exhibitorBusinessId: { in: businessIds },
      exhibition: { OR: [{ eventId: null }, { event: { archivedAt: null } }] },
    },
    select: { id: true, exhibitorBusinessId: true },
  });
  if (!participation) return null;
  const booking = await tx.stallBooking.findFirst({
    where: { ...which, exhibitionExhibitorId: participation.id, payment: { is: { status: { in: allowedPaymentStatuses as Array<"paid" | "partially_refunded" | "refunded"> } } } },
    orderBy: { createdAt: "desc" },
    include: {
      payment: { include: { pricingVersion: { select: { taxPercent: true } } } },
      stall: true,
      addOnItems: true,
      instalment: { include: { schedule: { include: { instalments: { orderBy: { number: "asc" } } } } } },
      exhibition: { include: { organizer: { select: { name: true, address: true, gst: true, pan: true } }, event: { select: { title: true, venue: true, city: true, startDate: true, endDate: true } } } },
    },
  });
  if (!booking || !booking.payment) return { participation, booking: null };
  const business = await tx.exhibitorBusiness.findUnique({ where: { id: participation.exhibitorBusinessId }, select: { companyName: true, address: true, gst: true, pan: true } });
  return { participation, booking, business };
}

router.get("/:id/pass", async (req, res) => {
  const found = await withExhibitorReadPermission(req.user!, "exhibitionExhibitor:view", (tx, businessIds) =>
    findPaidStallBooking(tx, req.params.id, businessIds, ["paid"], { AND: [FIRST_STALL_BOOKING, LIVE_STALL_BOOKING] }),
  );
  if (!found) return res.status(404).json({ error: "Participation not found" });
  if (!found.booking) return res.status(409).json({ error: "Your entry pass is available once your stall payment is confirmed." });
  if (found.booking.instalment && found.booking.instalment.schedule.status !== "COMPLETED") {
    return res.status(409).json({ error: "Your entry pass is ready once every part of your payment plan is paid.", code: "PLAN_NOT_COMPLETE" });
  }

  const { booking, business } = found;
  const token = createExhibitorPassToken(booking.id);
  const event = booking.exhibition.event;
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibitor.pass_issued",
    entityType: "StallBooking",
    entityId: booking.id,
    metadata: { participationId: req.params.id, exhibitionId: booking.exhibitionId },
  });
  res.json({
    token,
    qrImage: await generateQrDataUrl(token),
    pass: {
      bookingId: booking.id,
      stallCode: booking.stall.code,
      exhibitionName: event?.title ?? booking.exhibition.name,
      businessName: business?.companyName ?? null,
      startDate: event?.startDate ?? booking.exhibition.startDate,
      endDate: event?.endDate ?? booking.exhibition.endDate,
    },
  });
});

router.get("/:id/invoice", async (req, res) => {
  // Invoices are financial documents: same permission as payment history (owners/admins).
  // Each part of a payment plan has its own: ?paymentId= picks one, otherwise the latest.
  const paymentId = typeof req.query.paymentId === "string" ? req.query.paymentId : undefined;
  const found = await withExhibitorReadPermission(req.user!, "exhibitorPayment:view", (tx, businessIds) =>
    findPaidStallBooking(tx, req.params.id, businessIds, ["paid", "partially_refunded", "refunded"], paymentId ? { paymentId } : {}),
  );
  if (!found) return res.status(404).json({ error: "Participation not found" });
  if (!found.booking) return res.status(409).json({ error: "An invoice is available once your stall payment is confirmed." });

  const { booking, business } = found;
  const payment = booking.payment!;
  const event = booking.exhibition.event;
  const invoice = buildStallInvoice({
    paymentId: payment.id,
    paymentStatus: payment.status,
    currency: payment.currency,
    paidAt: payment.updatedAt,
    baseAmount: payment.baseAmount,
    platformFeeAmount: payment.platformFeeAmount,
    feePaidBy: payment.feePaidBy,
    gatewayFeeAmount: payment.gatewayFeeAmount,
    processingFeePaidBy: payment.processingFeePaidBy,
    taxAmount: payment.taxAmount,
    taxPercent: payment.pricingVersion?.taxPercent ?? null,
    discountAmount: payment.discountAmount,
    amount: payment.amount,
    refundedAmount: payment.refundedAmount,
    stall: { code: booking.stall.code, stallType: booking.stall.stallType, size: booking.stall.size, price: booking.stall.price },
    addOns: booking.addOnItems.map((item) => ({ name: item.name, quantity: item.quantity, unitPrice: item.unitPrice, lineTotal: item.lineTotal })),
    plan: booking.instalment ? { part: booking.instalment.number, total: booking.instalment.schedule.totalAmount, parts: booking.instalment.schedule.instalments.map((row) => ({ number: row.number, amount: row.amount, paid: row.status === "PAID" })) } : null,
    exhibition: {
      name: event?.title ?? booking.exhibition.name,
      venue: event?.venue ?? booking.exhibition.venue,
      city: event?.city ?? booking.exhibition.city,
      startDate: event?.startDate ?? booking.exhibition.startDate,
      endDate: event?.endDate ?? booking.exhibition.endDate,
    },
    seller: { name: booking.exhibition.organizer.name, address: booking.exhibition.organizer.address, gstin: booking.exhibition.organizer.gst, pan: booking.exhibition.organizer.pan },
    buyer: { name: business?.companyName ?? "Exhibitor", address: business?.address ?? null, gstin: business?.gst ?? null, pan: business?.pan ?? null },
  });
  await logAudit({
    actorUserId: req.user!.id,
    action: "exhibitor.invoice_generated",
    entityType: "Payment",
    entityId: payment.id,
    metadata: { participationId: req.params.id, invoiceNumber: invoice.invoiceNumber },
  });
  res.json({ invoice });
});

export default router;