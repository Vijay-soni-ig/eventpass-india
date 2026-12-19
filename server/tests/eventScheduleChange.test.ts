import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, bookFreeTicket, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { describeSchedule, scheduleChanged } from "../src/lib/eventScheduleChange";
import { renderNotificationTemplate } from "../src/lib/notificationTemplates";
import { runDispatcherTick } from "../src/lib/notificationDispatcher";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";

/**
 * When a published event moves, ticket holders, registrants and exhibitors must be told, not only
 * the organizer's followers. Checked here: who is told, that saving the same schedule again does
 * not send twice, and that drafts and unrelated edits send nothing.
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
    for (const subject of [...eventIds, ...organizerIds]) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`event-schedule:${subject}:%`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`event-schedule:${subject}:%`}`;
    }
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.eventRegistration.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventScheduleChange cleanup failed", error);
  } finally {
    await stop();
  }
});

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const base = { startDate: day("2027-03-10"), endDate: day("2027-03-11"), startTime: "10:00", endTime: null, venue: "Hall A", city: "Pune" };

test("only a change to dates, times, venue or city counts as a schedule change", () => {
  assert.equal(scheduleChanged(base, { ...base }), false);
  assert.equal(scheduleChanged(base, { ...base, startDate: day("2027-03-12") }), true);
  assert.equal(scheduleChanged(base, { ...base, startTime: "11:00" }), true);
  assert.equal(scheduleChanged(base, { ...base, venue: "Hall B" }), true);
  assert.equal(scheduleChanged(base, { ...base, city: "Mumbai" }), true);
});

test("the notice states the new date and venue, and only what changed", () => {
  const moved = describeSchedule({ ...base, startDate: day("2027-04-02"), endDate: day("2027-04-03") }, base);
  assert.equal(moved.newWhen, "2 Apr 2027 to 3 Apr 2027, 10:00");
  assert.equal(moved.newWhere, "");
  const relocated = describeSchedule({ ...base, venue: "Hall B", city: "Mumbai" }, base);
  assert.equal(relocated.newWhen, "");
  assert.equal(relocated.newWhere, "Hall B, Mumbai");
  const rendered = renderNotificationTemplate({ eventType: "EVENT_SCHEDULE_CHANGED_ATTENDEE", entityId: "e1", payload: { eventTitle: "Pune Summit", ...moved } });
  assert.deepEqual(rendered?.template.channels, ["IN_APP", "EMAIL"]);
  assert.match(rendered!.content.body, /New date: 2 Apr 2027 to 3 Apr 2027, 10:00\./);
  assert.match(rendered!.content.body, /refund/);
});

const intentsFor = (subject: string) =>
  prisma.$queryRaw<Array<{ idempotency_key: string; event_type: string; payload: Record<string, unknown> }>>`
    SELECT idempotency_key, event_type, payload FROM notification_intents WHERE idempotency_key LIKE ${`event-schedule:${subject}:%`}`;

async function patchEvent(token: string, eventId: string, body: Record<string, unknown>) {
  return fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
}

test("moving a published event tells registrants once, but not for drafts or unrelated edits", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "schedule", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  const mk = async (label: string, status: "PUBLISHED" | "DRAFT") => {
    const event = await prisma.event.create({
      data: { organizerId: organizer.organizerId, ownerId: organizer.userId, eventType: "CONFERENCE", title: `Schedule ${label} ${ts}`, status, visibility: "public", startDate: day("2027-03-10"), endDate: day("2027-03-10"), startTime: "10:00", timezone: "Asia/Kolkata", city: "Pune", venue: "Hall A" },
    });
    eventIds.push(event.id);
    const guest = await prisma.user.create({ data: { email: `schedule-${label}-${ts}@example.com`, passwordHash: "x", fullName: `Guest ${label}` } });
    userIds.push(guest.id);
    await prisma.eventRegistration.create({ data: { eventId: event.id, userId: guest.id, fullName: "Guest", email: guest.email, status: "CONFIRMED" } });
    return { event, guest };
  };
  const live = await mk("live", "PUBLISHED");
  const draft = await mk("draft", "DRAFT");

  // An edit that does not move anything sends nothing.
  assert.equal((await patchEvent(organizer.token, live.event.id, { title: `Schedule renamed ${ts}` })).status, 200);
  assert.equal((await intentsFor(live.event.id)).length, 0);

  // Moving the date notifies the registrant.
  const moved = await patchEvent(organizer.token, live.event.id, { startDate: "2027-04-02", endDate: "2027-04-02" });
  assert.equal(moved.status, 200, await moved.clone().text());
  const sent = await intentsFor(live.event.id);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].event_type, "EVENT_SCHEDULE_CHANGED_ATTENDEE");
  assert.equal(sent[0].payload.userId, live.guest.id);
  assert.match(String(sent[0].payload.newWhen), /2 Apr 2027/);

  // The dispatcher turns it into the in-app notice (the type has to exist in the database enum).
  for (let i = 0; i < 20 && !(await prisma.notification.findFirst({ where: { userId: live.guest.id, type: "EVENT_SCHEDULE_CHANGED_ATTENDEE" } })); i += 1) {
    await runDispatcherTick("schedule-test-worker");
  }
  const notice = await prisma.notification.findFirst({ where: { userId: live.guest.id, type: "EVENT_SCHEDULE_CHANGED_ATTENDEE" } });
  assert.ok(notice, "in-app notice stored");
  assert.match(notice.title, /new date or venue/);

  // Saving the same schedule again never sends a second notice.
  await patchEvent(organizer.token, live.event.id, { startDate: "2027-04-02", endDate: "2027-04-02" });
  assert.equal((await intentsFor(live.event.id)).length, 1);

  // A second real change does notify again.
  await patchEvent(organizer.token, live.event.id, { venue: "Hall C" });
  assert.equal((await intentsFor(live.event.id)).length, 2);

  // A draft is not visitor-facing: no notice.
  await patchEvent(organizer.token, draft.event.id, { startDate: "2027-05-01", endDate: "2027-05-01" });
  assert.equal((await intentsFor(draft.event.id)).length, 0);
});

test("every notification type the app sends exists in the database enum", async () => {
  const rows = await prisma.$queryRaw<Array<{ enumlabel: string }>>`SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid WHERE t.typname = 'NotificationType'`;
  const labels = new Set(rows.map((row) => row.enumlabel));
  for (const type of ["EVENT_SCHEDULE_CHANGED_ATTENDEE", "EVENT_SCHEDULE_CHANGED_EXHIBITOR", "EVENT_TICKETS_CONFIRMED"]) {
    assert.ok(labels.has(type), `${type} is a NotificationType`);
  }
});

test("moving a live exhibition tells ticket holders", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "schedule-exh", ts);
  organizerIds.push(organizer.organizerId);
  userIds.push(organizer.userId);
  const exhibitionId = organizer.firstExhibitionId;
  const ticketType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId } });
  const visitor = await bookFreeTicket(baseUrl, exhibitionId, ticketType.id, "schedule", ts);
  userIds.push(visitor.userId);
  // The ticket as it exists today: an Event ticket order on the exhibition's Event.
  assert.equal((await convertLegacyTicketBookings({ bookingId: visitor.body.booking.id })).converted, 1);

  const nextMonth = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
  const res = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}`, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizer.token}` }, body: JSON.stringify({ startDate: nextMonth, endDate: nextMonth }) });
  assert.equal(res.status, 200, await res.clone().text());
  const sent = (await intentsFor(exhibitionId)).concat(await intentsFor((await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).eventId ?? "none"));
  const attendee = sent.filter((row) => row.event_type === "EVENT_SCHEDULE_CHANGED_ATTENDEE");
  assert.equal(attendee.length, 1, JSON.stringify(sent));
  assert.equal(attendee[0].payload.userId, visitor.userId);
});
