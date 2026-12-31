import type { NotificationChannel } from "./notificationOutboxService";
import { getNotificationTemplate } from "./notificationTemplates";

/**
 * Which notifications a person can be sent, grouped by the part of the product
 * they come from, and the channels each one really goes out on.
 *
 * A notification goes out on a channel only when its recipient rule
 * (notificationEventRegistry) and its template (notificationTemplates) both
 * allow it, so `recipientChannels` mirrors the recipient rule and the template
 * narrows it further. Settings screens show a switch only where one can change
 * what is sent.
 */
export type NotificationAudience = "attendee" | "organizer" | "exhibitor" | "support";

type CatalogEntry = {
  eventType: string;
  audience: NotificationAudience;
  label: string;
  description: string;
  recipientChannels: NotificationChannel[];
  /** The handful most organizers want: shown first, the rest are folded away. */
  main?: true;
  /** Not sent until the person switches it on. */
  offByDefault?: true;
};

const ALL: NotificationChannel[] = ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"];
const IN_APP: NotificationChannel[] = ["IN_APP"];
const IN_APP_EMAIL: NotificationChannel[] = ["IN_APP", "EMAIL"];
const IN_APP_EMAIL_PUSH: NotificationChannel[] = ["IN_APP", "EMAIL", "PUSH"];

const CATALOG: CatalogEntry[] = [
  // Anyone: organizers they follow, events they registered for, their support requests.
  { eventType: "EVENT_PUBLISHED", audience: "attendee", label: "New events", description: "An organizer you follow publishes an event", recipientChannels: ALL },
  { eventType: "EVENT_UPDATED", audience: "attendee", label: "Event updates", description: "An event from an organizer you follow changes", recipientChannels: ALL },
  { eventType: "EVENT_DATE_CHANGED", audience: "attendee", label: "Date changes", description: "An event from an organizer you follow moves to new dates", recipientChannels: ALL },
  { eventType: "EVENT_TICKETS_AVAILABLE", audience: "attendee", label: "Tickets on sale", description: "Tickets open for an event from an organizer you follow", recipientChannels: ALL },
  { eventType: "ORGANIZER_PROFILE_UPDATED", audience: "attendee", label: "Organizer updates", description: "An organizer you follow updates their profile", recipientChannels: ALL },
  { eventType: "EXHIBITOR_JOINS_EVENT", audience: "attendee", label: "Exhibitors you follow", description: "An exhibitor you follow gets a place at an expo", recipientChannels: ALL },
  { eventType: "REGISTRATION_SUBMITTED", audience: "attendee", label: "Registration received", description: "Your registration for an event was received", recipientChannels: ALL },
  { eventType: "REGISTRATION_CONFIRMED", audience: "attendee", label: "Registration confirmed", description: "Your registration for an event was confirmed", recipientChannels: ALL },
  { eventType: "REGISTRATION_CANCELLED", audience: "attendee", label: "Registration cancelled", description: "Your registration for an event was cancelled", recipientChannels: ALL },
  { eventType: "WHATSAPP_CAMPAIGN", audience: "attendee", label: "Organizer messages", description: "Messages an organizer sends to people registered for their event", recipientChannels: ALL },
  { eventType: "EVENT_TICKET_RECEIVED", audience: "attendee", label: "Tickets sent to you", description: "Someone transfers an event ticket to you", recipientChannels: ALL },
  { eventType: "EVENT_TICKETS_CONFIRMED", audience: "attendee", label: "Ticket confirmation", description: "Your tickets are confirmed, with a PDF copy by email", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_REMINDER_DAY_BEFORE", audience: "attendee", label: "Reminder the day before", description: "An event you have a ticket or a confirmed seat for is tomorrow", recipientChannels: ALL },
  { eventType: "EVENT_REMINDER_MORNING", audience: "attendee", label: "Reminder on the day", description: "An event you have a ticket or a confirmed seat for is today", recipientChannels: ALL },
  { eventType: "EVENT_FEEDBACK_REPLY", audience: "attendee", label: "Replies to your comments", description: "The organizer replies to what you said about an event you went to", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_FEEDBACK_REQUEST", audience: "attendee", label: "Feedback requests", description: "The morning after an event you went to, a short question about how it was", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_SCHEDULE_CHANGED_ATTENDEE", audience: "attendee", label: "Date or venue changed", description: "An event you have tickets or a registration for changes its date or venue", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_CANCELLED_ATTENDEE", audience: "attendee", label: "Event cancelled", description: "An event you have tickets or a registration for is cancelled", recipientChannels: IN_APP_EMAIL },
  { eventType: "SUPPORT_STAFF_REPLIED", audience: "attendee", label: "Support replies", description: "Our support team replies to your request", recipientChannels: IN_APP_EMAIL },
  { eventType: "SUPPORT_STATUS_CHANGED", audience: "attendee", label: "Support request status", description: "Your support request is resolved or reopened", recipientChannels: IN_APP_EMAIL },

  // Organizer team members.
  { eventType: "EXHIBITOR_APPLICATION_SUBMITTED", audience: "organizer", main: true, label: "New exhibitor applications", description: "An exhibitor asks to take part in your event", recipientChannels: ALL },
  { eventType: "ORGANIZER_STALL_PAID", audience: "organizer", main: true, label: "Stall paid", description: "An exhibitor pays for a stall (team members who see payments)", recipientChannels: ALL },
  { eventType: "ORGANIZER_STALL_PLAN_MISSED", audience: "organizer", label: "Stall payment missed", description: "An exhibitor on a payment plan misses a date (team members who see payments)", recipientChannels: IN_APP_EMAIL },
  { eventType: "ORGANIZER_STALL_PLAN_RELEASED", audience: "organizer", label: "Stall freed after a missed payment", description: "A stall goes back on sale because a payment was missed (team members who see payments)", recipientChannels: IN_APP_EMAIL },
  { eventType: "ORGANIZER_TICKET_SOLD", audience: "organizer", main: true, offByDefault: true, label: "Every ticket sale", description: "One alert per booking. Off to start with, because a busy event sells all day (team members who see payments)", recipientChannels: ALL },
  { eventType: "ORGANIZER_TICKETS_LOW", audience: "organizer", main: true, label: "Tickets running low", description: "A ticket is nearly sold out, and when it is gone (team members who manage tickets)", recipientChannels: ALL },
  { eventType: "ORGANIZER_STALLS_LOW", audience: "organizer", main: true, label: "Stalls running low", description: "One in ten stalls is left, and when the hall is full (team members who manage stalls)", recipientChannels: ALL },
  { eventType: "ORGANIZER_DAILY_SUMMARY", audience: "organizer", main: true, label: "Daily summary", description: "Yesterday's tickets, stalls and sales at 9 in the morning. Quiet days send nothing (team members who see payments)", recipientChannels: ALL },
  { eventType: "BOOTH_DESIGN_SUBMITTED", audience: "organizer", label: "Booth designs to review", description: "An exhibitor sends the design of their stall for the 3D hall (team members who review applications)", recipientChannels: IN_APP },
  { eventType: "PARTICIPANT_CREATED", audience: "organizer", label: "Participant added", description: "A speaker, sponsor, vendor or other participant is added to your event (account that set up the organizer)", recipientChannels: ALL },
  { eventType: "PARTICIPANT_UPDATED", audience: "organizer", label: "Participant updated", description: "A participant's details change (account that set up the organizer)", recipientChannels: ALL },

  // Exhibitor team members.
  { eventType: "EXHIBITOR_APPLICATION_APPROVED", audience: "exhibitor", label: "Application approved", description: "An organizer approves your application", recipientChannels: IN_APP },
  { eventType: "EXHIBITOR_APPLICATION_REJECTED", audience: "exhibitor", label: "Application not approved", description: "An organizer turns down your application", recipientChannels: IN_APP },
  { eventType: "BOOTH_DESIGN_APPROVED", audience: "exhibitor", label: "Booth design approved", description: "An organizer approves your booth design for the 3D hall", recipientChannels: IN_APP },
  { eventType: "BOOTH_DESIGN_CHANGES_REQUESTED", audience: "exhibitor", label: "Booth design needs changes", description: "An organizer asks for changes to your booth design", recipientChannels: IN_APP },
  { eventType: "STALL_BOOKING_CONFIRMED", audience: "exhibitor", label: "Stall booked", description: "Your stall payment goes through", recipientChannels: IN_APP_EMAIL },
  { eventType: "STALL_PAYMENT_FAILED", audience: "exhibitor", label: "Stall payment failed", description: "Your stall payment does not go through", recipientChannels: IN_APP },
  { eventType: "STALL_INSTALMENT_REMINDER", audience: "exhibitor", label: "Stall payment due", description: "A payment of your stall plan is due soon, today, or was missed", recipientChannels: IN_APP_EMAIL },
  { eventType: "STALL_INSTALMENT_PAID", audience: "exhibitor", label: "Stall payment received", description: "A payment of your stall plan goes through, and what is left", recipientChannels: IN_APP_EMAIL },
  { eventType: "STALL_PLAN_RELEASED", audience: "exhibitor", label: "Stall released", description: "Your stall is released because a payment was missed", recipientChannels: IN_APP_EMAIL },
  { eventType: "STALL_RESERVATION_EXPIRED", audience: "exhibitor", label: "Stall hold expired", description: "A stall you held was released before payment (business owner)", recipientChannels: IN_APP_EMAIL },
  { eventType: "STALL_WAITLIST_OFFER", audience: "exhibitor", label: "Waitlist offers", description: "A stall you waited for is offered to you", recipientChannels: IN_APP },
  { eventType: "EXHIBITOR_KYC_RESUBMISSION_REQUIRED", audience: "exhibitor", label: "KYC needs attention", description: "Your business documents need to be sent again", recipientChannels: IN_APP_EMAIL_PUSH },
  { eventType: "EXHIBITOR_KYC_VERIFIED", audience: "exhibitor", label: "KYC verified", description: "Your business documents are verified", recipientChannels: IN_APP_EMAIL_PUSH },
  { eventType: "EVENT_FEEDBACK_DIGEST", audience: "organizer", label: "Feedback summary", description: "Once a day, how many people answered how your event was, and the average (team members who edit events)", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_FEEDBACK_REMOVED", audience: "organizer", label: "Comment taken down", description: "Our team takes down a comment shown on your event page after a report (team members who edit events)", recipientChannels: IN_APP_EMAIL },
  { eventType: "REFUND_REQUESTED", audience: "organizer", label: "Refund requests", description: "A visitor or exhibitor asks for a refund (team members who manage payments)", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_WAITLIST_SPOT", audience: "attendee", label: "Waitlist ticket available", description: "When a sold-out ticket you are waiting for frees up", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_SALES_OPEN", audience: "attendee", label: "Tickets on sale", description: "When tickets go on sale for an event you asked to hear about", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_ORGANIZER_MESSAGE", audience: "attendee", label: "Messages from organizers", description: "A note from the organizer of an event you have a ticket or registration for", recipientChannels: IN_APP_EMAIL },
  { eventType: "ORGANIZER_NUDGE_FIRST_EVENT", audience: "organizer", label: "Getting started: first event", description: "One tip if you have not created an event a couple of days after signing up (team members who edit events)", recipientChannels: IN_APP_EMAIL },
  { eventType: "ORGANIZER_NUDGE_PUBLISH", audience: "organizer", label: "Getting started: publish your event", description: "One reminder if your first event is still a draft a few days later (team members who edit events)", recipientChannels: IN_APP_EMAIL },
  { eventType: "ORGANIZER_PENDING_REMINDER", audience: "organizer", label: "Requests waiting for you", description: "A weekly reminder when exhibitor applications or refund requests have waited 3 days or more (team members who edit events)", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_CHECKOUT_REMINDER", audience: "attendee", label: "Tickets left behind", description: "One reminder when you started buying tickets and didn't finish", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_REVIEW_APPROVED", audience: "organizer", label: "Event approved to go live", description: "Our team approved your event, so you can publish it", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_REVIEW_REJECTED", audience: "organizer", label: "Event needs changes", description: "Our team could not approve your event yet and says what to fix", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_SEAT_CHANGED", audience: "attendee", label: "Seat changed", description: "You or the organizer changes the seat of your ticket", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_SEAT_FRIEND_JOINED", audience: "attendee", label: "Friend has a ticket", description: "A friend buys one of the seats you keep together", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_SEAT_GROUP_ENDED", audience: "attendee", label: "Booking with friends ended", description: "The time to pay for the seats you kept for friends is over", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_TICKET_TAKEN_BACK", audience: "attendee", label: "Ticket cancelled by the organizer", description: "The organizer takes back a ticket they sold or gave you at the counter", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_SEAT_LOST", audience: "organizer", label: "Paid ticket without a seat", description: "A payment arrived after the seat hold ran out and no seat was left (team members who edit events)", recipientChannels: IN_APP_EMAIL },
  { eventType: "PLATFORM_ANNOUNCEMENT", audience: "organizer", label: "Announcement from ExhibitTix", description: "A message the ExhibitTix team sent to all organizers or exhibitors", recipientChannels: IN_APP_EMAIL },
  { eventType: "ORGANIZER_SUSPENDED", audience: "organizer", label: "Organizer account suspended", description: "The ExhibitTix team suspended your organizer account", recipientChannels: IN_APP_EMAIL },
  { eventType: "ORGANIZER_REACTIVATED", audience: "organizer", label: "Organizer account reactivated", description: "The suspension on your organizer account was lifted", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_HELD_BY_ADMIN", audience: "organizer", label: "Event put on hold", description: "The ExhibitTix team took your event off sale for review", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_HOLD_RELEASED", audience: "organizer", label: "Event hold lifted", description: "The review is finished and your event is back", recipientChannels: IN_APP_EMAIL },
  { eventType: "PAYMENT_DISPUTE_OPENED", audience: "organizer", label: "Payment disputes", description: "A customer's bank disputes a payment (team members who manage payments)", recipientChannels: IN_APP_EMAIL },
  { eventType: "PAYOUT_PAID", audience: "organizer", label: "Payout paid", description: "A payout you asked for has been sent to your bank account", recipientChannels: IN_APP_EMAIL },
  { eventType: "PAYOUT_DECLINED", audience: "organizer", label: "Payout declined", description: "A payout request was declined and the money is back in your balance", recipientChannels: IN_APP_EMAIL },
  { eventType: "REFUND_REQUEST_DECIDED", audience: "attendee", label: "Refund request answered", description: "The organizer approves or declines your refund request", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_SCHEDULE_CHANGED_EXHIBITOR", audience: "exhibitor", label: "Date or venue changed", description: "An event you exhibit at changes its date or venue", recipientChannels: IN_APP_EMAIL },
  { eventType: "EVENT_CANCELLED_EXHIBITOR", audience: "exhibitor", label: "Event cancelled", description: "An event you exhibit at is cancelled", recipientChannels: IN_APP_EMAIL },

  // Platform support staff.
  { eventType: "SUPPORT_TICKET_CREATED", audience: "support", label: "New support requests", description: "Someone opens a support request", recipientChannels: IN_APP },
  { eventType: "SUPPORT_CUSTOMER_REPLIED", audience: "support", label: "Customer replies", description: "A customer replies to a support request", recipientChannels: IN_APP },
  { eventType: "SUPPORT_ASSIGNED", audience: "support", label: "Assigned to you", description: "A support request is assigned to you", recipientChannels: IN_APP },
  { eventType: "SUPPORT_INTERNAL_NOTE_ADDED", audience: "support", label: "Internal notes", description: "A teammate adds an internal note to a support request", recipientChannels: IN_APP },
];

export type NotificationCatalogItem = Omit<CatalogEntry, "recipientChannels" | "offByDefault" | "main"> & { main: boolean; channels: NotificationChannel[] };

const OFF_BY_DEFAULT = new Set(CATALOG.filter((entry) => entry.offByDefault).map((entry) => entry.eventType));

/** What happens when a person never touched the switch. */
export function sentByDefault(eventType: string): boolean {
  return !OFF_BY_DEFAULT.has(eventType);
}

/** Channels the notification can really go out on: what the recipient rule allows, narrowed by the template. */
function sendableChannels(entry: CatalogEntry): NotificationChannel[] {
  const template = getNotificationTemplate(entry.eventType);
  if (!template) return [];
  return entry.recipientChannels.filter((channel) => template.channels.includes(channel));
}

export function notificationCatalog(audiences: NotificationAudience[]): NotificationCatalogItem[] {
  return CATALOG.filter((entry) => audiences.includes(entry.audience))
    .map((entry) => ({ eventType: entry.eventType, audience: entry.audience, label: entry.label, description: entry.description, main: entry.main === true, channels: sendableChannels(entry) }))
    .filter((entry) => entry.channels.length > 0);
}

/** Every event type the catalogue knows, for tests. */
export const CATALOG_EVENT_TYPES = CATALOG.map((entry) => entry.eventType);

/**
 * Which groups apply to a person: everyone is an attendee; an organizer or exhibitor account, or a team
 * membership, adds that group (a new exhibitor sees it before creating their business); platform admins
 * handle support.
 */
export function audiencesFor(
  userType: string | null | undefined,
  roles: { platformAdmin: boolean; organizer: unknown[]; exhibitor: unknown[] },
): NotificationAudience[] {
  const audiences: NotificationAudience[] = ["attendee"];
  if (roles.organizer.length > 0 || userType === "organizer") audiences.push("organizer");
  if (roles.exhibitor.length > 0 || userType === "exhibitor") audiences.push("exhibitor");
  if (roles.platformAdmin) audiences.push("support");
  return audiences;
}
