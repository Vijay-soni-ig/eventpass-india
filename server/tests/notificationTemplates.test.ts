import assert from "node:assert/strict";
import test from "node:test";
import { getNotificationTemplate, renderNotificationTemplate, NOTIFICATION_TEMPLATES } from "../src/lib/notificationTemplates";

const FOLLOWER_EVENTS = [
  "EVENT_PUBLISHED",
  "EVENT_UPDATED",
  "EVENT_DATE_CHANGED",
  "EVENT_TICKETS_AVAILABLE",
  "ORGANIZER_PROFILE_UPDATED",
] as const;

const PARTICIPANT_EVENTS = [
  "PARTICIPANT_CREATED",
  "PARTICIPANT_UPDATED",
  "PARTICIPANT_SESSION_ASSIGNED",
  "PARTICIPANT_SPONSOR_PACKAGE_ASSIGNED",
  "PARTICIPANT_VENDOR_SERVICE_ASSIGNED",
] as const;

const EXHIBITOR_KYC_EVENTS = [
  "EXHIBITOR_KYC_RESUBMISSION_REQUIRED",
  "EXHIBITOR_KYC_VERIFIED",
] as const;

const REGISTRATION_EVENTS = [
  "REGISTRATION_SUBMITTED",
  "REGISTRATION_CONFIRMED",
  "REGISTRATION_CANCELLED",
] as const;

const STALL_PLAN_EVENTS = [
  "ORGANIZER_STALL_PLAN_MISSED",
  "ORGANIZER_STALL_PLAN_RELEASED",
  "STALL_INSTALMENT_REMINDER",
  "STALL_INSTALMENT_PAID",
  "STALL_PLAN_RELEASED",
] as const;

const ORGANIZER_ALERTS = [
  "EXHIBITOR_APPLICATION_SUBMITTED",
  "ORGANIZER_STALL_PAID",
  "ORGANIZER_TICKET_SOLD",
  "ORGANIZER_TICKETS_LOW",
  "ORGANIZER_STALLS_LOW",
  "ORGANIZER_DAILY_SUMMARY",
] as const;

const EXHIBITOR_LIFECYCLE_EVENTS = [
  "EXHIBITOR_APPLICATION_APPROVED",
  "EXHIBITOR_APPLICATION_REJECTED",
  "BOOTH_DESIGN_SUBMITTED",
  "BOOTH_DESIGN_APPROVED",
  "BOOTH_DESIGN_CHANGES_REQUESTED",
  "STALL_BOOKING_CONFIRMED",
  "STALL_PAYMENT_FAILED",
] as const;

test("notification template registry contains every foundation event", () => {
  assert.deepEqual(Object.keys(NOTIFICATION_TEMPLATES).sort(), [
    "EXHIBITOR_JOINS_EVENT",
    ...FOLLOWER_EVENTS,
    ...REGISTRATION_EVENTS,
    ...EXHIBITOR_KYC_EVENTS,
    ...EXHIBITOR_LIFECYCLE_EVENTS,
    "STALL_RESERVATION_EXPIRED",
    "STALL_WAITLIST_OFFER",
    "WHATSAPP_CAMPAIGN",
    ...PARTICIPANT_EVENTS,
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
    "EVENT_FEEDBACK_REQUEST",
    "EVENT_FEEDBACK_DIGEST",
    "EVENT_FEEDBACK_REMOVED",
    "EVENT_FEEDBACK_REPLY",
    "EVENT_SALES_OPEN",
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
    "PLATFORM_ANNOUNCEMENT",
    "ORGANIZER_REACTIVATED",
    "EVENT_SEAT_CHANGED",
    "EVENT_SEAT_FRIEND_JOINED",
    "EVENT_SEAT_GROUP_ENDED",
    "EVENT_TICKET_TAKEN_BACK",
    "EVENT_SEAT_LOST",
    "REFUND_REQUEST_DECIDED",
    "PAYOUT_PAID",
    "PAYOUT_DECLINED",
    "EVENT_CANCELLED_EXHIBITOR",
    "ORGANIZER_NUDGE_FIRST_EVENT",
    "ORGANIZER_NUDGE_PUBLISH",
    "ORGANIZER_PENDING_REMINDER",
    ...ORGANIZER_ALERTS,
    ...STALL_PLAN_EVENTS,
  ].sort());

  for (const eventType of FOLLOWER_EVENTS) {
    const template = getNotificationTemplate(eventType);
    assert.ok(template);
    assert.equal(template.version, 1);
    assert.deepEqual(template.channels, ["IN_APP", "EMAIL", "PUSH"]);
  }

  for (const eventType of PARTICIPANT_EVENTS) {
    const template = getNotificationTemplate(eventType);
    assert.ok(template);
    assert.equal(template.version, 1);
    assert.deepEqual(template.channels, ["IN_APP", "EMAIL", "PUSH"]);
  }

  for (const eventType of EXHIBITOR_KYC_EVENTS) {
    const template = getNotificationTemplate(eventType);
    assert.ok(template);
    assert.equal(template.version, 1);
    assert.deepEqual(template.channels, ["IN_APP", "EMAIL", "PUSH"]);
  }

  for (const eventType of EXHIBITOR_LIFECYCLE_EVENTS) {
    const template = getNotificationTemplate(eventType);
    assert.ok(template);
    assert.equal(template.version, 1);
    // A confirmed stall booking is also emailed, with the invoice attached as the receipt.
    assert.deepEqual(template.channels, eventType === "STALL_BOOKING_CONFIRMED" ? ["IN_APP", "EMAIL"] : ["IN_APP"]);
  }

  for (const eventType of STALL_PLAN_EVENTS) assert.deepEqual(getNotificationTemplate(eventType)?.channels, ["IN_APP", "EMAIL"]);
  for (const eventType of ORGANIZER_ALERTS) assert.deepEqual(getNotificationTemplate(eventType)?.channels, ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"]);

  assert.deepEqual(getNotificationTemplate("EXHIBITOR_JOINS_EVENT")?.channels, ["IN_APP", "EMAIL", "PUSH"]);

  const whatsappCampaignTemplate = getNotificationTemplate("WHATSAPP_CAMPAIGN");
  assert.ok(whatsappCampaignTemplate);
  assert.equal(whatsappCampaignTemplate.version, 1);
  assert.deepEqual(whatsappCampaignTemplate.channels, ["WHATSAPP"]);

  const stallTemplate = getNotificationTemplate("STALL_RESERVATION_EXPIRED");
  assert.ok(stallTemplate);
  assert.equal(stallTemplate.key, "stall-reservation-expired");
  assert.deepEqual(stallTemplate.channels, ["IN_APP", "EMAIL"]);
});

test("follower templates render caller-provided content without requiring provider details", () => {
  for (const eventType of FOLLOWER_EVENTS) {
    const rendered = renderNotificationTemplate({
      eventType,
      entityId: "exhibition-1",
      payload: {
        title: "Test notification",
        message: "Test message",
        actionUrl: "/exhibition/exhibition-1",
      },
    });
    assert.ok(rendered);
    assert.equal(rendered.content.title, "Test notification");
    assert.equal(rendered.content.body, "Test message");
    assert.equal(rendered.content.actionUrl, "/exhibition/exhibition-1");
  }
});

test("stall-expiry template renders safe payload fallback and dynamic stall label", () => {
  const rendered = renderNotificationTemplate({
    eventType: "STALL_RESERVATION_EXPIRED",
    entityId: "participation-1",
    payload: { stallLabel: "A-12" },
  });
  assert.ok(rendered);
  assert.match(rendered.content.body, /A-12/);
  assert.equal(rendered.content.actionUrl, "/exhibitor-dashboard/participations");
});

test("unknown notification event has no template", () => {
  assert.equal(getNotificationTemplate("UNKNOWN_EVENT"), null);
});

test("action URL rendering rejects open-redirect and script-executing URLs, falling back to a safe default", () => {
  const unsafeUrls = [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.example.com/phish",
    "https://evil.example.com",
    "http://evil.example.com",
  ];
  for (const actionUrl of unsafeUrls) {
    const rendered = renderNotificationTemplate({
      eventType: "EVENT_PUBLISHED",
      entityId: "exhibition-1",
      payload: { title: "t", message: "m", actionUrl },
    });
    assert.ok(rendered);
    assert.equal(rendered.content.actionUrl, "/notifications", `unsafe actionUrl must be rejected: ${actionUrl}`);
  }

  const safe = renderNotificationTemplate({
    eventType: "EVENT_PUBLISHED",
    entityId: "exhibition-1",
    payload: { title: "t", message: "m", actionUrl: "/exhibition/exhibition-1" },
  });
  assert.ok(safe);
  assert.equal(safe.content.actionUrl, "/exhibition/exhibition-1");
});

test("registration lifecycle templates render with all delivery channels", () => {
  for (const eventType of REGISTRATION_EVENTS) {
    const rendered = renderNotificationTemplate({
      eventType,
      entityId: "registration-1",
      payload: { eventTitle: "Example Expo", actionUrl: "/event/event-1" },
    });
    assert.ok(rendered);
    const expectedChannels = eventType === "REGISTRATION_CONFIRMED"
      ? ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"]
      : ["IN_APP", "EMAIL", "PUSH"];
    assert.deepEqual(rendered.template.channels, expectedChannels);
  }
});

test("support templates use generic content and never expose message bodies", () => {
  const events = [
    "SUPPORT_TICKET_CREATED",
    "SUPPORT_CUSTOMER_REPLIED",
    "SUPPORT_STAFF_REPLIED",
    "SUPPORT_STATUS_CHANGED",
    "SUPPORT_ASSIGNED",
    "SUPPORT_INTERNAL_NOTE_ADDED",
  ] as const;
  for (const eventType of events) {
    const rendered = renderNotificationTemplate({
      eventType,
      entityId: "support-ticket-1",
      payload: { body: "PRIVATE MESSAGE BODY", message: "PRIVATE MESSAGE BODY", ownerType: "exhibitor" },
    });
    assert.ok(rendered);
    assert.equal(rendered.template.version, 1);
    assert.equal(rendered.content.body.includes("PRIVATE MESSAGE BODY"), false);
    assert.equal(rendered.content.title.includes("PRIVATE MESSAGE BODY"), false);
  }
  assert.deepEqual(getNotificationTemplate("SUPPORT_INTERNAL_NOTE_ADDED")?.channels, ["IN_APP"]);
  assert.equal(
    renderNotificationTemplate({ eventType: "SUPPORT_STAFF_REPLIED", entityId: "t1", payload: { ownerType: "exhibitor" } })?.content.actionUrl,
    "/exhibitor-dashboard/support",
  );
  assert.equal(
    renderNotificationTemplate({ eventType: "SUPPORT_STATUS_CHANGED", entityId: "t1", payload: { ownerType: "organizer" } })?.content.actionUrl,
    "/organizer/support",
  );
});

test("event cancellation notices name the event, promise the refund and link to the right page", () => {
  const attendee = renderNotificationTemplate({
    eventType: "EVENT_CANCELLED_ATTENDEE",
    entityId: "event-1",
    payload: { eventTitle: "Pune Tech Expo", reason: "Venue unavailable", actionUrl: "https://evil.example.com" },
  });
  assert.ok(attendee);
  assert.equal(attendee.content.title, "Pune Tech Expo has been cancelled");
  assert.match(attendee.content.body, /refunding you in full/);
  assert.match(attendee.content.body, /Venue unavailable/);
  assert.equal(attendee.content.actionUrl, "/my-tickets", "the link is fixed, never taken from the payload");
  assert.deepEqual(attendee.template.channels, ["IN_APP", "EMAIL"]);

  const exhibitor = renderNotificationTemplate({ eventType: "EVENT_CANCELLED_EXHIBITOR", entityId: "participation-1", payload: {} });
  assert.ok(exhibitor);
  assert.equal(exhibitor.content.actionUrl, "/exhibitor-dashboard/participations");
  assert.match(exhibitor.content.body, /stall payment is being refunded/);
  assert.equal(exhibitor.content.body.includes("organizer's note"), false, "no empty note when there is no reason");
});
