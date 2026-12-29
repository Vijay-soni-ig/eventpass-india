import { prisma } from "./prisma";
import type { NotificationChannel } from "./notificationOutboxService";
import { getNotificationTemplate } from "./notificationTemplates";
import { organizerCan, exhibitorCan, type Permission } from "./permissions";

export interface ResolvedNotificationRecipient {
  userId: string;
  channels: NotificationChannel[];
}

export type NotificationRecipientResolver = (
  payload: Record<string, unknown>,
  entityId: string,
) => Promise<ResolvedNotificationRecipient[]>;

export interface NotificationEventDefinition {
  eventType: string;
  resolveRecipients: NotificationRecipientResolver;
}

type FollowerNotificationType =
  | "EVENT_PUBLISHED"
  | "EVENT_UPDATED"
  | "EVENT_DATE_CHANGED"
  | "EVENT_TICKETS_AVAILABLE"
  | "ORGANIZER_PROFILE_UPDATED";

type PreferenceField = "eventPublished" | "eventUpdated" | "eventDateChanged" | "ticketsAvailable" | "organizerProfileUpdated";

async function resolveEventParticipantRecipients(
  _payload: Record<string, unknown>,
  eventId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { organizer: { select: { bootstrappedByUserId: true } } },
  });
  const ownerId = event?.organizer?.bootstrappedByUserId;
  if (!ownerId) return [];
  const user = await prisma.user.findFirst({ where: { id: ownerId, suspended: false }, select: { id: true } });
  return user ? [{ userId: user.id, channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"] }] : [];
}

const FOLLOWER_PREFERENCE_FIELD: Record<FollowerNotificationType, PreferenceField> = {
  EVENT_PUBLISHED: "eventPublished",
  EVENT_UPDATED: "eventUpdated",
  EVENT_DATE_CHANGED: "eventDateChanged",
  EVENT_TICKETS_AVAILABLE: "ticketsAvailable",
  ORGANIZER_PROFILE_UPDATED: "organizerProfileUpdated",
};

async function resolveFollowerRecipients(
  payload: Record<string, unknown>,
  _entityId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const organizerId = typeof payload.organizerId === "string" ? payload.organizerId : null;
  const eventType = typeof payload.eventType === "string" ? payload.eventType as FollowerNotificationType : null;
  if (!organizerId || !eventType || !(eventType in FOLLOWER_PREFERENCE_FIELD)) return [];

  const follows = await prisma.organizerFollow.findMany({
    where: { organizerId, user: { suspended: false } },
    select: { userId: true },
  });
  if (follows.length === 0) return [];

  const userIds = follows.map(({ userId }) => userId);
  const field = FOLLOWER_PREFERENCE_FIELD[eventType];
  const prefs = await prisma.notificationPreference.findMany({
    where: { userId: { in: userIds } },
    select: {
      userId: true,
      eventPublished: true,
      eventUpdated: true,
      eventDateChanged: true,
      ticketsAvailable: true,
      organizerProfileUpdated: true,
    },
  });
  const optedOut = new Set(prefs.filter((pref) => pref[field] === false).map((pref) => pref.userId));

  return userIds
    .filter((userId) => !optedOut.has(userId))
    .map((userId) => ({
      userId,
      channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"] as NotificationChannel[],
    }));
}

async function resolveStallReservationExpired(
  _payload: Record<string, unknown>,
  participationId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const participation = await prisma.exhibitionExhibitor.findUnique({
    where: { id: participationId },
    select: { business: { select: { ownerId: true } } },
  });
  if (!participation?.business?.ownerId) return [];
  return [{ userId: participation.business.ownerId, channels: ["IN_APP", "EMAIL"] }];
}

async function resolveRegistrationRecipient(
  payload: Record<string, unknown>,
  _entityId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const userId = typeof payload.userId === "string" ? payload.userId : null;
  if (!userId) return [];
  const user = await prisma.user.findFirst({ where: { id: userId, suspended: false }, select: { id: true } });
  return user ? [{ userId: user.id, channels: ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"] }] : [];
}


// A reply to your comment: only the person who wrote it, in the app and by email.
async function resolveFeedbackAuthorRecipient(
  payload: Record<string, unknown>,
  entityId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const recipients = await resolveRegistrationRecipient(payload, entityId);
  return recipients.map((recipient) => ({ userId: recipient.userId, channels: ["IN_APP", "EMAIL"] as NotificationChannel[] }));
}

// Ticket confirmation: only the buyer, by email (with the PDF attached) and in the app.
async function resolveTicketConfirmationRecipient(
  payload: Record<string, unknown>,
  entityId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const recipients = await resolveRegistrationRecipient(payload, entityId);
  return recipients.map((recipient) => ({ userId: recipient.userId, channels: ["IN_APP", "EMAIL"] as NotificationChannel[] }));
}

async function resolveExhibitorKycRecipients(
  _payload: Record<string, unknown>,
  businessId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const business = await prisma.exhibitorBusiness.findUnique({
    where: { id: businessId },
    select: {
      ownerId: true,
      memberships: {
        where: { status: "active", user: { suspended: false } },
        select: { userId: true, role: true, customPermissions: true },
      },
    },
  });
  if (!business) return [];
  const ids = new Set([business.ownerId, ...business.memberships.filter((membership) => exhibitorCan(membership, "exhibitorBusiness:manage")).map((membership) => membership.userId).filter((id): id is string => Boolean(id))]);
  const users = await prisma.user.findMany({ where: { id: { in: [...ids] }, suspended: false }, select: { id: true } });
  return users.map((user) => ({ userId: user.id, channels: ["IN_APP", "EMAIL", "PUSH"] as NotificationChannel[] }));
}


async function resolveOrganizerParticipationRecipients(
  _payload: Record<string, unknown>,
  participationId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const participation = await prisma.exhibitionExhibitor.findUnique({
    where: { id: participationId },
    select: {
      exhibition: {
        select: {
          organizer: {
            select: {
              suspended: true,
              memberships: {
                where: { status: "active", user: { suspended: false } },
                select: { userId: true, role: true, customPermissions: true },
              },
            },
          },
        },
      },
    },
  });
  const organizer = participation?.exhibition.organizer;
  if (!organizer || organizer.suspended) return [];
  const candidateIds = [...new Set(
    organizer.memberships.filter((membership) => organizerCan(membership, "exhibitionExhibitor:manage")).map((membership) => membership.userId).filter((id): id is string => Boolean(id)),
  )];
  if (candidateIds.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: candidateIds }, suspended: false },
    select: { id: true },
  });
  return users.map((user) => ({ userId: user.id, channels: ["IN_APP"] }));
}

async function resolveExhibitorParticipationRecipients(
  _payload: Record<string, unknown>,
  participationId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const participation = await prisma.exhibitionExhibitor.findUnique({
    where: { id: participationId },
    select: {
      business: {
        select: {
          ownerId: true,
          suspended: true,
          memberships: {
            where: { status: "active", user: { suspended: false } },
            select: { userId: true, role: true, customPermissions: true },
          },
        },
      },
    },
  });
  const business = participation?.business;
  if (!business || business.suspended) return [];
  const candidateIds = [...new Set([
    business.ownerId,
    ...business.memberships.filter((membership) => exhibitorCan(membership, "exhibitionExhibitor:manage")).map((membership) => membership.userId),
  ].filter((id): id is string => Boolean(id)))];
  const users = await prisma.user.findMany({
    where: { id: { in: candidateIds }, suspended: false },
    select: { id: true },
  });
  return users.map((user) => ({ userId: user.id, channels: ["IN_APP"] }));
}

async function resolveSupportStaffRecipients(
  payload: Record<string, unknown>,
  ticketId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id: ticketId },
    select: { assignedToUserId: true },
  });
  if (!ticket) return [];
  const actorUserId = typeof payload.actorUserId === "string" ? payload.actorUserId : null;
  const candidateIds = ticket.assignedToUserId
    ? [ticket.assignedToUserId]
    : (await prisma.user.findMany({
        where: { platformRole: "super_admin", suspended: false },
        select: { id: true },
      })).map((user) => user.id);
  const ids = [...new Set(candidateIds)].filter((id) => id !== actorUserId);
  if (ids.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: ids }, platformRole: "super_admin", suspended: false },
    select: { id: true },
  });
  return users.map((user) => ({ userId: user.id, channels: ["IN_APP"] }));
}

async function resolveAllSupportStaffRecipients(
  payload: Record<string, unknown>,
): Promise<ResolvedNotificationRecipient[]> {
  const actorUserId = typeof payload.actorUserId === "string" ? payload.actorUserId : null;
  const users = await prisma.user.findMany({
    where: { platformRole: "super_admin", suspended: false, ...(actorUserId ? { id: { not: actorUserId } } : {}) },
    select: { id: true },
  });
  return users.map((user) => ({ userId: user.id, channels: ["IN_APP"] }));
}

async function resolveSupportCustomerRecipient(
  _payload: Record<string, unknown>,
  ticketId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id: ticketId },
    select: { requesterUserId: true },
  });
  if (!ticket?.requesterUserId) return [];
  const user = await prisma.user.findFirst({
    where: { id: ticket.requesterUserId, suspended: false },
    select: { id: true },
  });
  return user ? [{ userId: user.id, channels: ["IN_APP", "EMAIL"] }] : [];
}

async function resolveAssignedSupportStaff(
  payload: Record<string, unknown>,
  ticketId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id: ticketId },
    select: { assignedToUserId: true },
  });
  if (!ticket?.assignedToUserId || ticket.assignedToUserId === payload.actorUserId) return [];
  const user = await prisma.user.findFirst({
    where: { id: ticket.assignedToUserId, platformRole: "super_admin", suspended: false },
    select: { id: true },
  });
  return user ? [{ userId: user.id, channels: ["IN_APP"] }] : [];
}

// Event cancellation: a ticket holder or registrant, by the user id the
// cancellation job put in the payload (it only ever lists people with an order,
// ticket or registration for that event).
async function resolveCancelledEventAttendee(
  payload: Record<string, unknown>,
  _eventId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const userId = typeof payload.userId === "string" ? payload.userId : null;
  if (!userId) return [];
  const user = await prisma.user.findFirst({ where: { id: userId, suspended: false }, select: { id: true } });
  return user ? [{ userId: user.id, channels: ["IN_APP", "EMAIL"] }] : [];
}

// Money and cancellations: everyone who manages the exhibitor business (owner and admins), by email too.
async function resolveExhibitorByAppAndEmail(
  payload: Record<string, unknown>,
  participationId: string,
): Promise<ResolvedNotificationRecipient[]> {
  const recipients = await resolveExhibitorParticipationRecipients(payload, participationId);
  return recipients.map((recipient) => ({ userId: recipient.userId, channels: ["IN_APP", "EMAIL"] as NotificationChannel[] }));
}

// A visitor or exhibitor asked for a refund: everyone on the organizer team who may manage payments.
async function resolveRefundRequestedRecipients(payload: Record<string, unknown>): Promise<ResolvedNotificationRecipient[]> {
  const organizerId = typeof payload.organizerId === "string" ? payload.organizerId : null;
  if (!organizerId) return [];
  const organizer = await prisma.organizer.findUnique({
    where: { id: organizerId },
    select: { suspended: true, memberships: { where: { status: "active", user: { suspended: false } }, select: { userId: true, role: true, customPermissions: true } } },
  });
  if (!organizer || organizer.suspended) return [];
  const ids = [...new Set(organizer.memberships.filter((m) => m.userId && organizerCan(m, "payment:manage")).map((m) => m.userId as string))];
  return ids.map((userId) => ({ userId, channels: ["IN_APP", "EMAIL"] as NotificationChannel[] }));
}

// A Super Admin announcement: every active member of every live organizer, or every active exhibitor team member.
export async function broadcastRecipientUserIds(audience: string): Promise<string[]> {
  if (audience === "organizers") {
    const members = await prisma.organizerMembership.findMany({
      where: { status: "active", userId: { not: null }, user: { suspended: false }, organizer: { suspended: false } },
      select: { userId: true, role: true, customPermissions: true },
    });
    return [...new Set(members.filter((m) => organizerCan(m, "event:update")).map((m) => m.userId as string))];
  }
  if (audience === "exhibitors") {
    const members = await prisma.exhibitorMembership.findMany({
      where: { status: "active", userId: { not: null }, user: { suspended: false } },
      select: { userId: true },
    });
    return [...new Set(members.map((m) => m.userId as string))];
  }
  return [];
}

async function resolveBroadcastRecipients(payload: Record<string, unknown>): Promise<ResolvedNotificationRecipient[]> {
  const audience = typeof payload.audience === "string" ? payload.audience : "";
  const ids = await broadcastRecipientUserIds(audience);
  return ids.map((userId) => ({ userId, channels: ["IN_APP", "EMAIL"] as NotificationChannel[] }));
}

// A platform hold or release: everyone on the organizer team who may edit events.
async function resolveEventModerationRecipients(payload: Record<string, unknown>): Promise<ResolvedNotificationRecipient[]> {
  const organizerId = typeof payload.organizerId === "string" ? payload.organizerId : null;
  if (!organizerId) return [];
  const organizer = await prisma.organizer.findUnique({
    where: { id: organizerId },
    select: { memberships: { where: { status: "active", user: { suspended: false } }, select: { userId: true, role: true, customPermissions: true } } },
  });
  if (!organizer) return [];
  const ids = [...new Set(organizer.memberships.filter((m) => m.userId && organizerCan(m, "event:update")).map((m) => m.userId as string))];
  return ids.map((userId) => ({ userId, channels: ["IN_APP", "EMAIL"] as NotificationChannel[] }));
}

// A payout was paid or declined: the organizer team members who manage payments.
async function resolvePayoutRecipients(payload: Record<string, unknown>): Promise<ResolvedNotificationRecipient[]> {
  const organizerId = typeof payload.organizerId === "string" ? payload.organizerId : null;
  if (!organizerId) return [];
  const organizer = await prisma.organizer.findUnique({
    where: { id: organizerId },
    select: { memberships: { where: { status: "active", user: { suspended: false } }, select: { userId: true, role: true, customPermissions: true } } },
  });
  if (!organizer) return [];
  const ids = [...new Set(organizer.memberships.filter((m) => m.userId && organizerCan(m, "payment:manage")).map((m) => m.userId as string))];
  return ids.map((userId) => ({ userId, channels: ["IN_APP", "EMAIL"] as NotificationChannel[] }));
}

/**
 * Organizer alerts: the active team members of the organizer in the payload who hold one of these permissions.
 * WhatsApp goes only to someone who opted in with their number, and phone alerts only to someone who switched them on
 * for a device, so nobody else's row is ever tried and failed.
 */
async function organizerTeamAlertRecipients(payload: Record<string, unknown>, permission: Permission): Promise<ResolvedNotificationRecipient[]> {
  const organizerId = typeof payload.organizerId === "string" ? payload.organizerId : null;
  if (!organizerId) return [];
  const organizer = await prisma.organizer.findUnique({
    where: { id: organizerId },
    select: { suspended: true, memberships: { where: { status: "active", user: { suspended: false } }, select: { userId: true, role: true, customPermissions: true } } },
  });
  if (!organizer || organizer.suspended) return [];
  const ids = [...new Set(organizer.memberships.filter((m) => m.userId && organizerCan(m, permission)).map((m) => m.userId as string))];
  return withAlertChannels(ids);
}

async function withAlertChannels(userIds: string[]): Promise<ResolvedNotificationRecipient[]> {
  const [consents, devices] = await Promise.all([
    prisma.whatsAppConsent.findMany({ where: { userId: { in: userIds }, status: "OPTED_IN" }, select: { userId: true } }),
    prisma.notificationPushSubscription.findMany({ where: { userId: { in: userIds }, revokedAt: null }, select: { userId: true } }),
  ]);
  const onWhatsApp = new Set(consents.map((row) => row.userId));
  const onPhone = new Set(devices.map((row) => row.userId));
  return userIds.map((userId) => ({
    userId,
    channels: ["IN_APP", "EMAIL", ...(onPhone.has(userId) ? ["PUSH"] : []), ...(onWhatsApp.has(userId) ? ["WHATSAPP"] : [])] as NotificationChannel[],
  }));
}

/** Everyone who follows the exhibitor when the notice goes out. */
async function resolveExhibitorFollowers(payload: Record<string, unknown>): Promise<ResolvedNotificationRecipient[]> {
  if (typeof payload.exhibitorBusinessId !== "string") return [];
  const rows = await prisma.exhibitorFollow.findMany({ where: { exhibitorBusinessId: payload.exhibitorBusinessId, user: { suspended: false } }, select: { userId: true } });
  return withAlertChannels(rows.map((row) => row.userId));
}

/** An application to a hall event names its participation; one to any other event names its organizer. */
async function resolveApplicationRecipients(payload: Record<string, unknown>, participationId: string): Promise<ResolvedNotificationRecipient[]> {
  if (payload.eventParticipation === true) return organizerTeamAlertRecipients(payload, "eventExhibitor:manage");
  return withAlertChannels((await resolveOrganizerParticipationRecipients(payload, participationId)).map((recipient) => recipient.userId));
}

const teamWith = (permission: Permission): NotificationRecipientResolver => (payload) => organizerTeamAlertRecipients(payload, permission);

/** Central event registry. Recipient resolution is always server-side. */
export const NOTIFICATION_EVENTS: Record<string, NotificationEventDefinition> = {
  EVENT_PUBLISHED: { eventType: "EVENT_PUBLISHED", resolveRecipients: resolveFollowerRecipients },
  EVENT_UPDATED: { eventType: "EVENT_UPDATED", resolveRecipients: resolveFollowerRecipients },
  EVENT_DATE_CHANGED: { eventType: "EVENT_DATE_CHANGED", resolveRecipients: resolveFollowerRecipients },
  EVENT_TICKETS_AVAILABLE: { eventType: "EVENT_TICKETS_AVAILABLE", resolveRecipients: resolveFollowerRecipients },
  ORGANIZER_PROFILE_UPDATED: { eventType: "ORGANIZER_PROFILE_UPDATED", resolveRecipients: resolveFollowerRecipients },
  STALL_RESERVATION_EXPIRED: {
    eventType: "STALL_RESERVATION_EXPIRED",
    resolveRecipients: resolveStallReservationExpired,
  },
  STALL_WAITLIST_OFFER: { eventType: "STALL_WAITLIST_OFFER", resolveRecipients: resolveExhibitorParticipationRecipients },
  REGISTRATION_SUBMITTED: { eventType: "REGISTRATION_SUBMITTED", resolveRecipients: resolveRegistrationRecipient },
  REGISTRATION_CONFIRMED: { eventType: "REGISTRATION_CONFIRMED", resolveRecipients: resolveRegistrationRecipient },
  REGISTRATION_CANCELLED: { eventType: "REGISTRATION_CANCELLED", resolveRecipients: resolveRegistrationRecipient },
  PARTICIPANT_CREATED: { eventType: "PARTICIPANT_CREATED", resolveRecipients: resolveEventParticipantRecipients },
  PARTICIPANT_UPDATED: { eventType: "PARTICIPANT_UPDATED", resolveRecipients: resolveEventParticipantRecipients },
  PARTICIPANT_SESSION_ASSIGNED: { eventType: "PARTICIPANT_SESSION_ASSIGNED", resolveRecipients: resolveEventParticipantRecipients },
  PARTICIPANT_SPONSOR_PACKAGE_ASSIGNED: { eventType: "PARTICIPANT_SPONSOR_PACKAGE_ASSIGNED", resolveRecipients: resolveEventParticipantRecipients },
  WHATSAPP_CAMPAIGN: { eventType: "WHATSAPP_CAMPAIGN", resolveRecipients: resolveRegistrationRecipient },
  EXHIBITOR_KYC_RESUBMISSION_REQUIRED: { eventType: "EXHIBITOR_KYC_RESUBMISSION_REQUIRED", resolveRecipients: resolveExhibitorKycRecipients },
  EXHIBITOR_KYC_VERIFIED: { eventType: "EXHIBITOR_KYC_VERIFIED", resolveRecipients: resolveExhibitorKycRecipients },
  EXHIBITOR_APPLICATION_SUBMITTED: { eventType: "EXHIBITOR_APPLICATION_SUBMITTED", resolveRecipients: resolveApplicationRecipients },
  EXHIBITOR_APPLICATION_APPROVED: { eventType: "EXHIBITOR_APPLICATION_APPROVED", resolveRecipients: resolveExhibitorParticipationRecipients },
  EXHIBITOR_APPLICATION_REJECTED: { eventType: "EXHIBITOR_APPLICATION_REJECTED", resolveRecipients: resolveExhibitorParticipationRecipients },
  BOOTH_DESIGN_SUBMITTED: { eventType: "BOOTH_DESIGN_SUBMITTED", resolveRecipients: resolveOrganizerParticipationRecipients },
  BOOTH_DESIGN_APPROVED: { eventType: "BOOTH_DESIGN_APPROVED", resolveRecipients: resolveExhibitorParticipationRecipients },
  BOOTH_DESIGN_CHANGES_REQUESTED: { eventType: "BOOTH_DESIGN_CHANGES_REQUESTED", resolveRecipients: resolveExhibitorParticipationRecipients },
  STALL_BOOKING_CONFIRMED: { eventType: "STALL_BOOKING_CONFIRMED", resolveRecipients: resolveExhibitorParticipationRecipients },
  STALL_PAYMENT_FAILED: { eventType: "STALL_PAYMENT_FAILED", resolveRecipients: resolveExhibitorParticipationRecipients },
  PARTICIPANT_VENDOR_SERVICE_ASSIGNED: { eventType: "PARTICIPANT_VENDOR_SERVICE_ASSIGNED", resolveRecipients: resolveEventParticipantRecipients },
  SUPPORT_TICKET_CREATED: { eventType: "SUPPORT_TICKET_CREATED", resolveRecipients: resolveSupportStaffRecipients },
  SUPPORT_CUSTOMER_REPLIED: { eventType: "SUPPORT_CUSTOMER_REPLIED", resolveRecipients: resolveSupportStaffRecipients },
  SUPPORT_STAFF_REPLIED: { eventType: "SUPPORT_STAFF_REPLIED", resolveRecipients: resolveSupportCustomerRecipient },
  SUPPORT_STATUS_CHANGED: { eventType: "SUPPORT_STATUS_CHANGED", resolveRecipients: resolveSupportCustomerRecipient },
  SUPPORT_ASSIGNED: { eventType: "SUPPORT_ASSIGNED", resolveRecipients: resolveAssignedSupportStaff },
  SUPPORT_INTERNAL_NOTE_ADDED: { eventType: "SUPPORT_INTERNAL_NOTE_ADDED", resolveRecipients: resolveAllSupportStaffRecipients },
  EVENT_CANCELLED_ATTENDEE: { eventType: "EVENT_CANCELLED_ATTENDEE", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_TICKET_RECEIVED: { eventType: "EVENT_TICKET_RECEIVED", resolveRecipients: resolveRegistrationRecipient },
  EVENT_TICKETS_CONFIRMED: { eventType: "EVENT_TICKETS_CONFIRMED", resolveRecipients: resolveTicketConfirmationRecipient },
  EVENT_REMINDER_DAY_BEFORE: { eventType: "EVENT_REMINDER_DAY_BEFORE", resolveRecipients: resolveRegistrationRecipient },
  EVENT_REMINDER_MORNING: { eventType: "EVENT_REMINDER_MORNING", resolveRecipients: resolveRegistrationRecipient },
  EVENT_FEEDBACK_REQUEST: { eventType: "EVENT_FEEDBACK_REQUEST", resolveRecipients: resolveRegistrationRecipient },
  // The organizer team members who may edit events: the daily feedback summary, and a shown comment taken down.
  EVENT_FEEDBACK_DIGEST: { eventType: "EVENT_FEEDBACK_DIGEST", resolveRecipients: resolveEventModerationRecipients },
  EVENT_FEEDBACK_REMOVED: { eventType: "EVENT_FEEDBACK_REMOVED", resolveRecipients: resolveEventModerationRecipients },
  EVENT_FEEDBACK_REPLY: { eventType: "EVENT_FEEDBACK_REPLY", resolveRecipients: resolveFeedbackAuthorRecipient },
  EVENT_CANCELLED_EXHIBITOR: { eventType: "EVENT_CANCELLED_EXHIBITOR", resolveRecipients: resolveExhibitorByAppAndEmail },
  REFUND_REQUESTED: { eventType: "REFUND_REQUESTED", resolveRecipients: resolveRefundRequestedRecipients },
  PAYMENT_DISPUTE_OPENED: { eventType: "PAYMENT_DISPUTE_OPENED", resolveRecipients: resolveRefundRequestedRecipients },
  EVENT_ORGANIZER_MESSAGE: { eventType: "EVENT_ORGANIZER_MESSAGE", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_CHECKOUT_REMINDER: { eventType: "EVENT_CHECKOUT_REMINDER", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_WAITLIST_SPOT: { eventType: "EVENT_WAITLIST_SPOT", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_SALES_OPEN: { eventType: "EVENT_SALES_OPEN", resolveRecipients: resolveCancelledEventAttendee },
  ORGANIZER_NUDGE_FIRST_EVENT: { eventType: "ORGANIZER_NUDGE_FIRST_EVENT", resolveRecipients: resolveEventModerationRecipients },
  ORGANIZER_NUDGE_PUBLISH: { eventType: "ORGANIZER_NUDGE_PUBLISH", resolveRecipients: resolveEventModerationRecipients },
  ORGANIZER_PENDING_REMINDER: { eventType: "ORGANIZER_PENDING_REMINDER", resolveRecipients: resolveEventModerationRecipients },
  ORGANIZER_STALL_PAID: { eventType: "ORGANIZER_STALL_PAID", resolveRecipients: teamWith("payment:view") },
  ORGANIZER_STALL_PLAN_MISSED: { eventType: "ORGANIZER_STALL_PLAN_MISSED", resolveRecipients: teamWith("payment:view") },
  ORGANIZER_STALL_PLAN_RELEASED: { eventType: "ORGANIZER_STALL_PLAN_RELEASED", resolveRecipients: teamWith("payment:view") },
  STALL_INSTALMENT_REMINDER: { eventType: "STALL_INSTALMENT_REMINDER", resolveRecipients: resolveExhibitorByAppAndEmail },
  STALL_INSTALMENT_PAID: { eventType: "STALL_INSTALMENT_PAID", resolveRecipients: resolveExhibitorByAppAndEmail },
  STALL_PLAN_RELEASED: { eventType: "STALL_PLAN_RELEASED", resolveRecipients: resolveExhibitorByAppAndEmail },
  ORGANIZER_TICKET_SOLD: { eventType: "ORGANIZER_TICKET_SOLD", resolveRecipients: teamWith("payment:view") },
  ORGANIZER_TICKETS_LOW: { eventType: "ORGANIZER_TICKETS_LOW", resolveRecipients: teamWith("ticketType:manage") },
  ORGANIZER_STALLS_LOW: { eventType: "ORGANIZER_STALLS_LOW", resolveRecipients: teamWith("stall:manage") },
  EXHIBITOR_JOINS_EVENT: { eventType: "EXHIBITOR_JOINS_EVENT", resolveRecipients: resolveExhibitorFollowers },
  ORGANIZER_DAILY_SUMMARY: { eventType: "ORGANIZER_DAILY_SUMMARY", resolveRecipients: teamWith("payment:view") },
  EVENT_REVIEW_APPROVED: { eventType: "EVENT_REVIEW_APPROVED", resolveRecipients: resolveEventModerationRecipients },
  EVENT_REVIEW_REJECTED: { eventType: "EVENT_REVIEW_REJECTED", resolveRecipients: resolveEventModerationRecipients },
  EVENT_SEAT_CHANGED: { eventType: "EVENT_SEAT_CHANGED", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_SEAT_FRIEND_JOINED: { eventType: "EVENT_SEAT_FRIEND_JOINED", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_SEAT_GROUP_ENDED: { eventType: "EVENT_SEAT_GROUP_ENDED", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_TICKET_TAKEN_BACK: { eventType: "EVENT_TICKET_TAKEN_BACK", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_SEAT_LOST: { eventType: "EVENT_SEAT_LOST", resolveRecipients: resolveEventModerationRecipients },
  EVENT_HELD_BY_ADMIN: { eventType: "EVENT_HELD_BY_ADMIN", resolveRecipients: resolveEventModerationRecipients },
  PLATFORM_ANNOUNCEMENT: { eventType: "PLATFORM_ANNOUNCEMENT", resolveRecipients: resolveBroadcastRecipients },
  ORGANIZER_SUSPENDED: { eventType: "ORGANIZER_SUSPENDED", resolveRecipients: resolveEventModerationRecipients },
  ORGANIZER_REACTIVATED: { eventType: "ORGANIZER_REACTIVATED", resolveRecipients: resolveEventModerationRecipients },
  EVENT_HOLD_RELEASED: { eventType: "EVENT_HOLD_RELEASED", resolveRecipients: resolveEventModerationRecipients },
  PAYOUT_PAID: { eventType: "PAYOUT_PAID", resolveRecipients: resolvePayoutRecipients },
  PAYOUT_DECLINED: { eventType: "PAYOUT_DECLINED", resolveRecipients: resolvePayoutRecipients },
  REFUND_REQUEST_DECIDED: { eventType: "REFUND_REQUEST_DECIDED", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_SCHEDULE_CHANGED_ATTENDEE: { eventType: "EVENT_SCHEDULE_CHANGED_ATTENDEE", resolveRecipients: resolveCancelledEventAttendee },
  EVENT_SCHEDULE_CHANGED_EXHIBITOR: { eventType: "EVENT_SCHEDULE_CHANGED_EXHIBITOR", resolveRecipients: resolveExhibitorByAppAndEmail },
};

export function getNotificationEvent(eventType: string): NotificationEventDefinition | null {
  const definition = NOTIFICATION_EVENTS[eventType];
  if (!definition || !getNotificationTemplate(eventType)) return null;
  return definition;
}
