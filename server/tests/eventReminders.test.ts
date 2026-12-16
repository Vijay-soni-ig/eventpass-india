import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import {
  eventStartInstant,
  isReminderDue,
  reminderContent,
  reminderDueAt,
  runEventReminderTick,
  zonedWallTimeToUtc,
} from "../src/lib/eventReminders";
import { renderNotificationTemplate } from "../src/lib/notificationTemplates";
import { runDispatcherTick } from "../src/lib/notificationDispatcher";

/**
 * Day-before and morning-of reminders: the timing rules (pure), then a real run
 * against the database that checks who is reminded, that it only goes out once,
 * and that it is not sent for events that should not get one.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    for (const eventId of eventIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`event-reminder:%:${eventId}:%`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`event-reminder:%:${eventId}:%`}`;
    }
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.eventReminderRun.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventRegistration.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventReminders cleanup failed", error);
  } finally {
    await stop();
  }
});

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

test("wall-clock times resolve in the event's own timezone", () => {
  assert.equal(zonedWallTimeToUtc("2027-03-01", "18:00", "Asia/Kolkata").toISOString(), "2027-03-01T12:30:00.000Z");
  assert.equal(zonedWallTimeToUtc("2027-01-15", "07:00", "America/New_York").toISOString(), "2027-01-15T12:00:00.000Z");
  // Daylight saving: New York is UTC-4 in July.
  assert.equal(zonedWallTimeToUtc("2027-07-15", "07:00", "America/New_York").toISOString(), "2027-07-15T11:00:00.000Z");
  // A timezone the runtime does not know falls back to India time instead of failing.
  assert.equal(zonedWallTimeToUtc("2027-03-01", "18:00", "Not/AZone").toISOString(), "2027-03-01T12:30:00.000Z");
});

test("the day-before reminder is 6 pm the evening before, the morning one 7 am, earlier for early starts", () => {
  const event = { startDate: day("2027-03-10"), startTime: "10:00", timezone: "Asia/Kolkata" };
  assert.equal(reminderDueAt("DAY_BEFORE", event).toISOString(), "2027-03-09T12:30:00.000Z");
  assert.equal(reminderDueAt("MORNING", event).toISOString(), "2027-03-10T01:30:00.000Z");
  // An 8 am start gets its morning reminder two hours ahead, at 6 am.
  assert.equal(reminderDueAt("MORNING", { ...event, startTime: "08:00" }).toISOString(), "2027-03-10T00:30:00.000Z");
  // An all-day event has no start time; it still gets the 7 am reminder.
  assert.equal(reminderDueAt("MORNING", { ...event, startTime: null }).toISOString(), "2027-03-10T01:30:00.000Z");
});

test("a reminder is due only from its time, for a few hours, and never once the event has started", () => {
  const event = { startDate: day("2027-03-10"), startTime: "10:00", timezone: "Asia/Kolkata" };
  const at = (iso: string) => new Date(iso);
  assert.equal(isReminderDue("DAY_BEFORE", event, at("2027-03-09T12:29:00Z")), false, "a minute early");
  assert.equal(isReminderDue("DAY_BEFORE", event, at("2027-03-09T12:30:00Z")), true);
  assert.equal(isReminderDue("DAY_BEFORE", event, at("2027-03-09T18:29:00Z")), true, "still inside the window");
  assert.equal(isReminderDue("DAY_BEFORE", event, at("2027-03-09T19:00:00Z")), false, "worker was down too long: skipped");
  assert.equal(isReminderDue("MORNING", event, at("2027-03-10T01:30:00Z")), true);
  assert.equal(isReminderDue("MORNING", event, at("2027-03-10T04:30:00Z")), false, "event has started");
  assert.equal(eventStartInstant({ ...event, startTime: null }).toISOString(), "2027-03-10T18:29:00.000Z");
});

test("the reminder says when and where, and points ticket holders at My Tickets", () => {
  const event = { id: "e1", title: "Pune Tech Summit", startDate: day("2027-03-10"), startTime: "14:30", timezone: "Asia/Kolkata", venue: "Hall A", city: "Pune", attendanceMode: "IN_PERSON" };
  const dayBefore = reminderContent("DAY_BEFORE", event, true);
  assert.equal(dayBefore.title, "Tomorrow: Pune Tech Summit");
  assert.match(dayBefore.message, /tomorrow, Wed, 10 Mar at 2:30 pm at Hall A, Pune\. Your ticket is in My Tickets\./);
  const morning = reminderContent("MORNING", { ...event, attendanceMode: "ONLINE", startTime: null }, false);
  assert.equal(morning.title, "Today: Pune Tech Summit");
  assert.equal(morning.message, "Pune Tech Summit is today, Wed, 10 Mar (online).");

  // The join link goes to people with a ticket or a confirmed seat, never for an in-person event.
  const link = "https://meet.example.com/pune";
  const online = { ...event, attendanceMode: "ONLINE", startTime: null, onlineJoinUrl: link };
  assert.match(reminderContent("MORNING", online, true).message, /Your ticket is in My Tickets\. Join online: https:\/\/meet\.example\.com\/pune$/);
  assert.equal(reminderContent("MORNING", online, false).message, `Pune Tech Summit is today, Wed, 10 Mar (online). Join online: ${link}`);
  assert.ok(!reminderContent("MORNING", { ...event, onlineJoinUrl: link }, true).message.includes(link));

  for (const eventType of ["EVENT_REMINDER_DAY_BEFORE", "EVENT_REMINDER_MORNING"]) {
    const rendered = renderNotificationTemplate({ eventType, entityId: "e1", payload: { title: "T", message: "M", actionUrl: "/my-tickets" } });
    assert.deepEqual(rendered?.template.channels, ["IN_APP", "EMAIL", "PUSH", "WHATSAPP"]);
    assert.deepEqual(rendered?.content, { title: "T", body: "M", actionUrl: "/my-tickets" });
  }
});

async function newUser(label: string) {
  const user = await prisma.user.create({ data: { email: `reminder-${label}-${ts}@example.com`, passwordHash: "x", fullName: `Reminder ${label}` } });
  userIds.push(user.id);
  return user;
}

async function newEvent(organizerId: string, ownerId: string, label: string, extra: Record<string, unknown> = {}) {
  const event = await prisma.event.create({
    data: {
      organizerId,
      ownerId,
      eventType: "CONFERENCE",
      title: `Reminder ${label} ${ts}`,
      status: "PUBLISHED",
      visibility: "public",
      startDate: day("2027-03-10"),
      startTime: "10:00",
      timezone: "Asia/Kolkata",
      city: "Pune",
      venue: "Hall A",
      ...extra,
    },
  });
  eventIds.push(event.id);
  return event;
}

async function register(eventId: string, userId: string, email: string, status: "CONFIRMED" | "PENDING" | "CANCELLED" | "WAITLISTED") {
  await prisma.eventRegistration.create({ data: { eventId, userId, fullName: "Guest", email, status } });
}

const intentsFor = (eventId: string, kind: string) =>
  prisma.$queryRaw<Array<{ idempotency_key: string; event_type: string; payload: Record<string, unknown>; available_at: Date }>>`
    SELECT idempotency_key, event_type, payload, available_at FROM notification_intents
    WHERE idempotency_key LIKE ${`event-reminder:${kind}:${eventId}:%`}`;

test("confirmed attendees are reminded once; waitlisted, pending and cancelled people are not", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "reminders", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  const event = await newEvent(organizer.organizerId, organizer.userId, "main");
  const [confirmed, pending, waitlisted, cancelled] = await Promise.all(["c", "p", "w", "x"].map(newUser));
  await register(event.id, confirmed.id, confirmed.email, "CONFIRMED");
  await register(event.id, pending.id, pending.email, "PENDING");
  await register(event.id, waitlisted.id, waitlisted.email, "WAITLISTED");
  await register(event.id, cancelled.id, cancelled.email, "CANCELLED");

  // 6:30 pm India time the evening before.
  const eveningBefore = new Date("2027-03-09T13:00:00Z");
  assert.ok((await runEventReminderTick(eveningBefore, 500)) >= 1);

  const sent = await intentsFor(event.id, "DAY_BEFORE");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].event_type, "EVENT_REMINDER_DAY_BEFORE");
  assert.equal(sent[0].idempotency_key, `event-reminder:DAY_BEFORE:${event.id}:${confirmed.id}`);
  assert.equal(sent[0].payload.userId, confirmed.id);
  assert.equal(sent[0].payload.actionUrl, `/event/${event.id}`);
  assert.deepEqual(sent[0].payload.whatsappParameters, [event.title, "Wed, 10 Mar at 10:00 am"]);
  assert.match(String(sent[0].payload.message), /is tomorrow/);

  // The dispatcher turns it into the in-app notice (the type has to exist in the database enum).
  for (let i = 0; i < 20 && !(await prisma.notification.findFirst({ where: { userId: confirmed.id, type: "EVENT_REMINDER_DAY_BEFORE" } })); i += 1) {
    await runDispatcherTick("reminder-test-worker");
  }
  const notice = await prisma.notification.findFirst({ where: { userId: confirmed.id, type: "EVENT_REMINDER_DAY_BEFORE" } });
  assert.equal(notice?.title, `Tomorrow: ${event.title}`);
  assert.equal(notice?.actionUrl, `/event/${event.id}`);

  // Ticking again, or from a second worker, never sends it twice.
  await runEventReminderTick(eveningBefore, 500);
  await runEventReminderTick(new Date("2027-03-09T14:00:00Z"), 500);
  assert.equal((await intentsFor(event.id, "DAY_BEFORE")).length, 1);
  assert.equal((await prisma.eventReminderRun.findUnique({ where: { eventId_kind: { eventId: event.id, kind: "DAY_BEFORE" } } }))?.recipients, 1);

  // The morning reminder is a separate send, to whoever holds a seat then, including someone who joined after the first one.
  const late = await newUser("late");
  await register(event.id, late.id, late.email, "CONFIRMED");
  await runEventReminderTick(new Date("2027-03-10T01:45:00Z"), 500);
  const morning = await intentsFor(event.id, "MORNING");
  assert.deepEqual(morning.map((row) => row.payload.userId).sort(), [confirmed.id, late.id].sort());
  assert.match(String(morning[0].payload.message), /is today/);
});

test("no reminder goes out for a draft, cancelled or archived event, or after it has started", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "reminders-skip", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  const guest = await newUser("skip");
  const draft = await newEvent(organizer.organizerId, organizer.userId, "draft", { status: "DRAFT" });
  const cancelled = await newEvent(organizer.organizerId, organizer.userId, "cancelled", { status: "CANCELLED" });
  const archived = await newEvent(organizer.organizerId, organizer.userId, "archived", { archivedAt: new Date() });
  const started = await newEvent(organizer.organizerId, organizer.userId, "started");
  for (const event of [draft, cancelled, archived, started]) {
    await prisma.eventRegistration.create({ data: { eventId: event.id, userId: guest.id, fullName: "Guest", email: `${event.id}@example.com`, status: "CONFIRMED" } });
  }

  await runEventReminderTick(new Date("2027-03-09T13:00:00Z"), 500);
  for (const event of [draft, cancelled, archived]) {
    assert.equal((await intentsFor(event.id, "DAY_BEFORE")).length, 0, `${event.title} gets nothing`);
  }
  assert.equal((await intentsFor(started.id, "DAY_BEFORE")).length, 1, "the live event does get its reminder");

  const startedAfter = await newEvent(organizer.organizerId, organizer.userId, "late-window");
  await prisma.eventRegistration.create({ data: { eventId: startedAfter.id, userId: guest.id, fullName: "Guest", email: `${startedAfter.id}@example.com`, status: "CONFIRMED" } });
  await runEventReminderTick(new Date("2027-03-10T06:00:00Z"), 500);
  assert.equal((await intentsFor(startedAfter.id, "MORNING")).length, 0, "the event started at 10:00 India time, 04:30 UTC");
});

test("reminders go to the current holder of a live ticket, not to whoever bought it", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "reminders-holder", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  const event = await newEvent(organizer.organizerId, organizer.userId, "holder", { attendanceMode: "ONLINE", onlineJoinUrl: "https://meet.example.com/holder" });
  const [holder, refunded] = await Promise.all(["h", "r"].map(newUser));
  const type = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "Pass", price: 0, currency: "INR", capacity: 5, status: "ACTIVE" } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const issue = async (userId: string, status: "ACTIVE" | "REFUNDED", code: string) => {
    const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id } });
    const order = await prisma.eventTicketOrder.create({ data: { eventId: event.id, userId, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" } });
    await prisma.eventTicket.create({ data: { eventId: event.id, eventTicketOrderId: order.id, eventTicketTypeId: type.id, userId, attendeeName: "Guest", attendeeEmail: `${code}@example.com`, ticketCode: `${code}-${ts}`, qrTokenHash: `${code}-qr-${ts}`, status } });
  };
  await issue(holder.id, "ACTIVE", "rh");
  await issue(refunded.id, "REFUNDED", "rr");

  await runEventReminderTick(new Date("2027-03-09T13:00:00Z"), 500);
  const sent = await intentsFor(event.id, "DAY_BEFORE");
  assert.deepEqual(sent.map((row) => row.idempotency_key.split(":").pop()), [holder.id], "only the live ticket holder is reminded");
  assert.match(String(sent[0].payload.message), /Join online: https:\/\/meet\.example\.com\/holder/);
});
