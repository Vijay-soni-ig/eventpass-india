import { Bell, BarChart3, Wallet, ShieldAlert, Undo2, Armchair, Megaphone, Calendar, CalendarClock, Star, Flag, CalendarX, Ticket, Sparkles, Building2, Store, ClipboardList, UserRound, Presentation, Handshake, Store as VendorIcon, MessageCircle, CheckCircle2, XCircle, CreditCard, Paintbrush, type LucideIcon } from "lucide-react";

const NOTIFICATION_TYPE_ICON: Record<string, LucideIcon> = {
  EVENT_PUBLISHED: Sparkles, EVENT_UPDATED: Calendar, EVENT_DATE_CHANGED: CalendarClock, EVENT_TICKETS_AVAILABLE: Ticket, ORGANIZER_PROFILE_UPDATED: Building2,
  EVENT_CANCELLED_ATTENDEE: CalendarX, EVENT_CANCELLED_EXHIBITOR: CalendarX,
  EVENT_TICKET_RECEIVED: Ticket, EVENT_TICKET_TAKEN_BACK: Ticket, EVENT_REMINDER_DAY_BEFORE: CalendarClock, EVENT_REMINDER_MORNING: CalendarClock, EVENT_FEEDBACK_REQUEST: Star, EVENT_FEEDBACK_DIGEST: Star, EVENT_FEEDBACK_REMOVED: Flag, EVENT_FEEDBACK_REPLY: MessageCircle, EVENT_SALES_OPEN: Ticket,
  STALL_RESERVATION_EXPIRED: Store, REGISTRATION_SUBMITTED: ClipboardList, REGISTRATION_CONFIRMED: ClipboardList, REGISTRATION_CANCELLED: ClipboardList,
  PARTICIPANT_CREATED: UserRound, PARTICIPANT_UPDATED: UserRound, PARTICIPANT_SESSION_ASSIGNED: Presentation, PARTICIPANT_SPONSOR_PACKAGE_ASSIGNED: Handshake, PARTICIPANT_VENDOR_SERVICE_ASSIGNED: VendorIcon, WHATSAPP_CAMPAIGN: MessageCircle,
  EXHIBITOR_APPLICATION_SUBMITTED: ClipboardList, EXHIBITOR_APPLICATION_APPROVED: CheckCircle2, EXHIBITOR_APPLICATION_REJECTED: XCircle,
  BOOTH_DESIGN_SUBMITTED: Paintbrush, BOOTH_DESIGN_APPROVED: CheckCircle2, BOOTH_DESIGN_CHANGES_REQUESTED: Paintbrush,
  STALL_BOOKING_CONFIRMED: Store, STALL_PAYMENT_FAILED: CreditCard, STALL_WAITLIST_OFFER: Store,
  EXHIBITOR_JOINS_EVENT: Store, ORGANIZER_STALL_PAID: Wallet, ORGANIZER_STALL_PLAN_MISSED: Wallet, ORGANIZER_STALL_PLAN_RELEASED: Store, STALL_INSTALMENT_REMINDER: Wallet, STALL_INSTALMENT_PAID: Wallet, STALL_PLAN_RELEASED: Store, ORGANIZER_TICKET_SOLD: Ticket, ORGANIZER_TICKETS_LOW: Ticket, ORGANIZER_STALLS_LOW: Store, ORGANIZER_DAILY_SUMMARY: BarChart3, ORGANIZER_PENDING_REMINDER: ClipboardList,
  EVENT_TICKETS_CONFIRMED: Ticket, EVENT_WAITLIST_SPOT: Ticket, EVENT_CHECKOUT_REMINDER: Ticket, EVENT_ORGANIZER_MESSAGE: MessageCircle, EVENT_SCHEDULE_CHANGED_ATTENDEE: CalendarClock, EVENT_SCHEDULE_CHANGED_EXHIBITOR: CalendarClock,
  EVENT_SEAT_CHANGED: Armchair, EVENT_SEAT_LOST: Armchair, EVENT_SEAT_FRIEND_JOINED: Armchair, EVENT_SEAT_GROUP_ENDED: Armchair,
  REFUND_REQUESTED: Undo2, REFUND_REQUEST_DECIDED: Undo2, PAYMENT_DISPUTE_OPENED: ShieldAlert, PAYOUT_PAID: Wallet, PAYOUT_DECLINED: Wallet,
  EVENT_HELD_BY_ADMIN: ShieldAlert, EVENT_HOLD_RELEASED: CheckCircle2, EVENT_REVIEW_APPROVED: CheckCircle2, EVENT_REVIEW_REJECTED: XCircle, ORGANIZER_SUSPENDED: ShieldAlert, ORGANIZER_REACTIVATED: CheckCircle2,
  EXHIBITOR_KYC_VERIFIED: CheckCircle2, EXHIBITOR_KYC_RESUBMISSION_REQUIRED: ClipboardList, PLATFORM_ANNOUNCEMENT: Megaphone, ORGANIZER_NUDGE_FIRST_EVENT: Sparkles, ORGANIZER_NUDGE_PUBLISH: Sparkles,
  SUPPORT_TICKET_CREATED: MessageCircle, SUPPORT_CUSTOMER_REPLIED: MessageCircle, SUPPORT_STAFF_REPLIED: MessageCircle, SUPPORT_STATUS_CHANGED: MessageCircle, SUPPORT_ASSIGNED: MessageCircle, SUPPORT_INTERNAL_NOTE_ADDED: MessageCircle,
};
const NOTIFICATION_TYPE_LABEL: Record<string, string> = {
  EVENT_PUBLISHED: "New event", EVENT_UPDATED: "Event updated", EVENT_DATE_CHANGED: "Date changed", EVENT_TICKETS_AVAILABLE: "Tickets available", ORGANIZER_PROFILE_UPDATED: "Organizer update",
  EVENT_CANCELLED_ATTENDEE: "Event cancelled", EVENT_CANCELLED_EXHIBITOR: "Event cancelled",
  EVENT_TICKET_RECEIVED: "Ticket received", EVENT_TICKET_TAKEN_BACK: "Ticket cancelled", EVENT_REMINDER_DAY_BEFORE: "Event tomorrow", EVENT_REMINDER_MORNING: "Event today", EVENT_FEEDBACK_REQUEST: "How was it?", EVENT_FEEDBACK_DIGEST: "New feedback", EVENT_FEEDBACK_REMOVED: "Comment taken down", EVENT_FEEDBACK_REPLY: "Organizer replied", EVENT_SALES_OPEN: "Tickets on sale",
  STALL_RESERVATION_EXPIRED: "Reservation expired", REGISTRATION_SUBMITTED: "Registration submitted", REGISTRATION_CONFIRMED: "Registration confirmed", REGISTRATION_CANCELLED: "Registration cancelled",
  PARTICIPANT_CREATED: "Participant added", PARTICIPANT_UPDATED: "Participant updated", PARTICIPANT_SESSION_ASSIGNED: "Session assignment", PARTICIPANT_SPONSOR_PACKAGE_ASSIGNED: "Sponsor package assignment", PARTICIPANT_VENDOR_SERVICE_ASSIGNED: "Vendor service assignment", WHATSAPP_CAMPAIGN: "WhatsApp campaign",
  EXHIBITOR_APPLICATION_SUBMITTED: "New exhibitor application", EXHIBITOR_APPLICATION_APPROVED: "Application approved", EXHIBITOR_APPLICATION_REJECTED: "Application not approved",
  BOOTH_DESIGN_SUBMITTED: "Booth design to review", BOOTH_DESIGN_APPROVED: "Booth design approved", BOOTH_DESIGN_CHANGES_REQUESTED: "Booth design needs changes",
  STALL_BOOKING_CONFIRMED: "Stall booking confirmed", STALL_PAYMENT_FAILED: "Stall payment unsuccessful", STALL_WAITLIST_OFFER: "Stall offered to you",
  EXHIBITOR_JOINS_EVENT: "Exhibitor you follow", ORGANIZER_STALL_PAID: "Stall paid", ORGANIZER_STALL_PLAN_MISSED: "Payment missed", ORGANIZER_STALL_PLAN_RELEASED: "Stall free again", STALL_INSTALMENT_REMINDER: "Payment due", STALL_INSTALMENT_PAID: "Payment received", STALL_PLAN_RELEASED: "Stall released", ORGANIZER_TICKET_SOLD: "Tickets sold", ORGANIZER_TICKETS_LOW: "Tickets running low", ORGANIZER_STALLS_LOW: "Stalls running low", ORGANIZER_DAILY_SUMMARY: "Daily summary", ORGANIZER_PENDING_REMINDER: "Waiting for you",
  EVENT_TICKETS_CONFIRMED: "Tickets confirmed", EVENT_WAITLIST_SPOT: "Ticket available", EVENT_CHECKOUT_REMINDER: "Tickets left behind", EVENT_ORGANIZER_MESSAGE: "From the organizer", EVENT_SCHEDULE_CHANGED_ATTENDEE: "Date or venue changed", EVENT_SCHEDULE_CHANGED_EXHIBITOR: "Date or venue changed",
  EVENT_SEAT_CHANGED: "Seat changed", EVENT_SEAT_LOST: "Ticket without a seat", EVENT_SEAT_FRIEND_JOINED: "Friend has a ticket", EVENT_SEAT_GROUP_ENDED: "Booking with friends ended",
  REFUND_REQUESTED: "Refund request", REFUND_REQUEST_DECIDED: "Refund answered", PAYMENT_DISPUTE_OPENED: "Payment dispute", PAYOUT_PAID: "Payout paid", PAYOUT_DECLINED: "Payout declined",
  EVENT_HELD_BY_ADMIN: "Event on hold", EVENT_HOLD_RELEASED: "Hold lifted", EVENT_REVIEW_APPROVED: "Event approved", EVENT_REVIEW_REJECTED: "Event needs changes", ORGANIZER_SUSPENDED: "Account suspended", ORGANIZER_REACTIVATED: "Account active again",
  EXHIBITOR_KYC_VERIFIED: "Documents verified", EXHIBITOR_KYC_RESUBMISSION_REQUIRED: "Documents need attention", PLATFORM_ANNOUNCEMENT: "From ExhibitTix", ORGANIZER_NUDGE_FIRST_EVENT: "Getting started", ORGANIZER_NUDGE_PUBLISH: "Getting started",
  SUPPORT_TICKET_CREATED: "New support request", SUPPORT_CUSTOMER_REPLIED: "Customer replied", SUPPORT_STAFF_REPLIED: "Support replied", SUPPORT_STATUS_CHANGED: "Support request", SUPPORT_ASSIGNED: "Assigned to you", SUPPORT_INTERNAL_NOTE_ADDED: "Internal note",
};
/** The server can send a type this screen has no picture for yet: it still shows, with a bell. */
export const notificationIcon = (type: string): LucideIcon => NOTIFICATION_TYPE_ICON[type] ?? Bell;
export const notificationLabel = (type: string): string => NOTIFICATION_TYPE_LABEL[type] ?? "Update";
export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime(); const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "just now"; if (minutes < 60) return `${minutes}m`; const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`; const days = Math.floor(hours / 24); if (days < 7) return `${days}d`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}