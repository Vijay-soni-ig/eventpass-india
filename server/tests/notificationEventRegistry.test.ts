import assert from "node:assert/strict";
import test from "node:test";
import { getNotificationEvent, NOTIFICATION_EVENTS } from "../src/lib/notificationEventRegistry";

const FOUNDATION_EVENTS = [
  "EVENT_PUBLISHED",
  "EVENT_UPDATED",
  "EVENT_DATE_CHANGED",
  "EVENT_TICKETS_AVAILABLE",
  "ORGANIZER_PROFILE_UPDATED",
  "STALL_RESERVATION_EXPIRED",
  "STALL_WAITLIST_OFFER",
  "REGISTRATION_SUBMITTED",
  "REGISTRATION_CONFIRMED",
  "REGISTRATION_CANCELLED",
  "PARTICIPANT_CREATED",
  "PARTICIPANT_UPDATED",
  "PARTICIPANT_SESSION_ASSIGNED",
  "PARTICIPANT_SPONSOR_PACKAGE_ASSIGNED",
  "PARTICIPANT_VENDOR_SERVICE_ASSIGNED",
  "WHATSAPP_CAMPAIGN",
  "EXHIBITOR_KYC_RESUBMISSION_REQUIRED",
  "EXHIBITOR_KYC_VERIFIED",
  "EXHIBITOR_APPLICATION_SUBMITTED",
  "EXHIBITOR_APPLICATION_APPROVED",
  "EXHIBITOR_APPLICATION_REJECTED",
  "STALL_BOOKING_CONFIRMED",
  "STALL_PAYMENT_FAILED",
  "SUPPORT_TICKET_CREATED",
  "SUPPORT_CUSTOMER_REPLIED",
  "SUPPORT_STAFF_REPLIED",
  "SUPPORT_STATUS_CHANGED",
  "SUPPORT_ASSIGNED",
  "SUPPORT_INTERNAL_NOTE_ADDED",
  "EVENT_CANCELLED_ATTENDEE",
  "EVENT_TICKET_RECEIVED",
  "EVENT_TICKETS_CONFIRMED",
  "EVENT_REMINDER_DAY_BEFORE",
  "EVENT_REMINDER_MORNING",
  "EVENT_SCHEDULE_CHANGED_ATTENDEE",
  "EVENT_SCHEDULE_CHANGED_EXHIBITOR",
  "REFUND_REQUESTED",
  "PAYMENT_DISPUTE_OPENED",
  "EVENT_CHECKOUT_REMINDER",
  "EVENT_ORGANIZER_MESSAGE",
  "EVENT_WAITLIST_SPOT",
  "EVENT_REVIEW_APPROVED",
  "EVENT_REVIEW_REJECTED",
  "EVENT_HELD_BY_ADMIN",
  "EVENT_HOLD_RELEASED",
  "ORGANIZER_SUSPENDED",
  "ORGANIZER_REACTIVATED",
  "EVENT_SEAT_CHANGED",
  "EVENT_SEAT_LOST",
  "REFUND_REQUEST_DECIDED",
  "PAYOUT_PAID",
  "PAYOUT_DECLINED",
  "EVENT_CANCELLED_EXHIBITOR",
] as const;

test("notification event registry covers every foundation event", () => {
  assert.deepEqual(Object.keys(NOTIFICATION_EVENTS).sort(), [...FOUNDATION_EVENTS].sort());
  for (const eventType of FOUNDATION_EVENTS) {
    const definition = getNotificationEvent(eventType);
    assert.ok(definition);
    assert.equal(definition.eventType, eventType);
    assert.equal(typeof definition.resolveRecipients, "function");
  }
});

test("unknown notification event is rejected by the registry", () => {
  assert.equal(getNotificationEvent("UNKNOWN_EVENT"), null);
});

test("registration lifecycle notification events are registered", () => {
  assert.ok(getNotificationEvent("REGISTRATION_SUBMITTED"));
  assert.ok(getNotificationEvent("REGISTRATION_CONFIRMED"));
  assert.ok(getNotificationEvent("REGISTRATION_CANCELLED"));
});
