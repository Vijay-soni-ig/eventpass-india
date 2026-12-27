import { Calendar, CalendarClock, Star, Flag, CalendarX, Ticket, Sparkles, Building2, Store, ClipboardList, UserRound, Presentation, Handshake, Store as VendorIcon, MessageCircle, CheckCircle2, XCircle, CreditCard, Paintbrush, type LucideIcon } from "lucide-react";
import type { NotificationType } from "@/types/notification";

export const NOTIFICATION_TYPE_ICON: Record<NotificationType, LucideIcon> = {
  EVENT_PUBLISHED: Sparkles, EVENT_UPDATED: Calendar, EVENT_DATE_CHANGED: CalendarClock, EVENT_TICKETS_AVAILABLE: Ticket, ORGANIZER_PROFILE_UPDATED: Building2,
  EVENT_CANCELLED_ATTENDEE: CalendarX, EVENT_CANCELLED_EXHIBITOR: CalendarX,
  EVENT_TICKET_RECEIVED: Ticket, EVENT_TICKET_TAKEN_BACK: Ticket, EVENT_REMINDER_DAY_BEFORE: CalendarClock, EVENT_REMINDER_MORNING: CalendarClock, EVENT_FEEDBACK_REQUEST: Star, EVENT_FEEDBACK_DIGEST: Star, EVENT_FEEDBACK_REMOVED: Flag, EVENT_FEEDBACK_REPLY: MessageCircle, EVENT_SALES_OPEN: Ticket,
  STALL_RESERVATION_EXPIRED: Store, REGISTRATION_SUBMITTED: ClipboardList, REGISTRATION_CONFIRMED: ClipboardList, REGISTRATION_CANCELLED: ClipboardList,
  PARTICIPANT_CREATED: UserRound, PARTICIPANT_UPDATED: UserRound, PARTICIPANT_SESSION_ASSIGNED: Presentation, PARTICIPANT_SPONSOR_PACKAGE_ASSIGNED: Handshake, PARTICIPANT_VENDOR_SERVICE_ASSIGNED: VendorIcon, WHATSAPP_CAMPAIGN: MessageCircle,
  EXHIBITOR_APPLICATION_SUBMITTED: ClipboardList, EXHIBITOR_APPLICATION_APPROVED: CheckCircle2, EXHIBITOR_APPLICATION_REJECTED: XCircle,
  BOOTH_DESIGN_SUBMITTED: Paintbrush, BOOTH_DESIGN_APPROVED: CheckCircle2, BOOTH_DESIGN_CHANGES_REQUESTED: Paintbrush,
  STALL_BOOKING_CONFIRMED: Store, STALL_PAYMENT_FAILED: CreditCard,
};
export const NOTIFICATION_TYPE_LABEL: Record<NotificationType, string> = {
  EVENT_PUBLISHED: "New event", EVENT_UPDATED: "Event updated", EVENT_DATE_CHANGED: "Date changed", EVENT_TICKETS_AVAILABLE: "Tickets available", ORGANIZER_PROFILE_UPDATED: "Organizer update",
  EVENT_CANCELLED_ATTENDEE: "Event cancelled", EVENT_CANCELLED_EXHIBITOR: "Event cancelled",
  EVENT_TICKET_RECEIVED: "Ticket received", EVENT_TICKET_TAKEN_BACK: "Ticket cancelled", EVENT_REMINDER_DAY_BEFORE: "Event tomorrow", EVENT_REMINDER_MORNING: "Event today", EVENT_FEEDBACK_REQUEST: "How was it?", EVENT_FEEDBACK_DIGEST: "New feedback", EVENT_FEEDBACK_REMOVED: "Comment taken down", EVENT_FEEDBACK_REPLY: "Organizer replied", EVENT_SALES_OPEN: "Tickets on sale",
  STALL_RESERVATION_EXPIRED: "Reservation expired", REGISTRATION_SUBMITTED: "Registration submitted", REGISTRATION_CONFIRMED: "Registration confirmed", REGISTRATION_CANCELLED: "Registration cancelled",
  PARTICIPANT_CREATED: "Participant added", PARTICIPANT_UPDATED: "Participant updated", PARTICIPANT_SESSION_ASSIGNED: "Session assignment", PARTICIPANT_SPONSOR_PACKAGE_ASSIGNED: "Sponsor package assignment", PARTICIPANT_VENDOR_SERVICE_ASSIGNED: "Vendor service assignment", WHATSAPP_CAMPAIGN: "WhatsApp campaign",
  EXHIBITOR_APPLICATION_SUBMITTED: "New exhibitor application", EXHIBITOR_APPLICATION_APPROVED: "Application approved", EXHIBITOR_APPLICATION_REJECTED: "Application not approved",
  BOOTH_DESIGN_SUBMITTED: "Booth design to review", BOOTH_DESIGN_APPROVED: "Booth design approved", BOOTH_DESIGN_CHANGES_REQUESTED: "Booth design needs changes",
  STALL_BOOKING_CONFIRMED: "Stall booking confirmed", STALL_PAYMENT_FAILED: "Stall payment unsuccessful",
};
export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime(); const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "just now"; if (minutes < 60) return `${minutes}m`; const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`; const days = Math.floor(hours / 24); if (days < 7) return `${days}d`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}