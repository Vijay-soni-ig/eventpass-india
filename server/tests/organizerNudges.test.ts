import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { runOrganizerNudgeTick } from "../src/lib/organizerNudges";

/** Getting-started tips: once per organizer, only inside the window, never for suspended organizers. */
const ts = Date.now();
const DAY = 24 * 60 * 60_000;
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const keys = organizerIds.flatMap((id) => [`organizer-nudge:first-event:${id}`, `organizer-nudge:publish:${id}`]);
    await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key = ANY(${keys}::text[]))`;
    await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key = ANY(${keys}::text[])`;
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
  } catch (error) {
    console.error("organizerNudges cleanup failed", error);
  } finally {
    await stop();
  }
});

const ownerOf = new Map<string, string>();

async function organizer(label: string, ageDays: number, extra: { suspended?: boolean } = {}) {
  const o = await bootstrapOrganizer(baseUrl, `nudge-${label}`, ts);
  organizerIds.push(o.organizerId);
  ownerOf.set(o.organizerId, o.userId);
  await prisma.event.deleteMany({ where: { organizerId: o.organizerId } });
  await prisma.organizer.update({ where: { id: o.organizerId }, data: { createdAt: new Date(Date.now() - ageDays * DAY), ...(extra.suspended ? { suspended: true } : {}) } });
  return o;
}

async function addEvent(organizerId: string, label: string, ageDays: number, data: { status?: "DRAFT" | "PUBLISHED"; archivedAt?: Date } = {}) {
  const event = await prisma.event.create({
    data: { organizer: { connect: { id: organizerId } }, owner: { connect: { id: ownerOf.get(organizerId)! } }, eventType: "CONFERENCE", title: `Nudge ${label} ${ts}`, status: data.status ?? "DRAFT", visibility: "public", venue: "Hall", city: "Pune", startDate: new Date("2037-03-01"), endDate: new Date("2037-03-02"), createdAt: new Date(Date.now() - ageDays * DAY), archivedAt: data.archivedAt ?? null },
  });
  eventIds.push(event.id);
  return event;
}

const intents = (organizerId: string, kind: "first-event" | "publish") =>
  prisma.$queryRaw<Array<{ event_type: string; payload: { organizerId: string; eventTitle?: string } }>>`SELECT event_type, payload FROM notification_intents WHERE idempotency_key = ${`organizer-nudge:${kind}:${organizerId}`}`;

const tick = () => runOrganizerNudgeTick(Date.now(), { force: true });

test("an organizer with no event after two days gets one first-event tip, and ticking again adds none", async () => {
  const o = await organizer("first", 13);
  await tick();
  const rows = await intents(o.organizerId, "first-event");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].event_type, "ORGANIZER_NUDGE_FIRST_EVENT");
  assert.equal(rows[0].payload.organizerId, o.organizerId);
  await tick();
  assert.equal((await intents(o.organizerId, "first-event")).length, 1);
});

test("no first-event tip too early, after two weeks, when suspended, or once an event exists", async () => {
  const early = await organizer("early", 1);
  const old = await organizer("old", 20);
  const suspended = await organizer("susp", 12, { suspended: true });
  const hasEvent = await organizer("hasev", 12);
  await addEvent(hasEvent.organizerId, "hasev", 0);
  await tick();
  for (const o of [early, old, suspended, hasEvent]) assert.equal((await intents(o.organizerId, "first-event")).length, 0);
});

test("a draft still unpublished after three days gets one publish reminder naming the event", async () => {
  const o = await organizer("pub", 12);
  const draft = await addEvent(o.organizerId, "pub", 4);
  await tick();
  const rows = await intents(o.organizerId, "publish");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].event_type, "ORGANIZER_NUDGE_PUBLISH");
  assert.equal(rows[0].payload.eventTitle, draft.title);
  await tick();
  assert.equal((await intents(o.organizerId, "publish")).length, 1);
});

test("no publish reminder for a fresh draft, an archived draft, or an organizer who has published", async () => {
  const fresh = await organizer("fresh", 12);
  await addEvent(fresh.organizerId, "fresh", 1);
  const archived = await organizer("arch", 12);
  await addEvent(archived.organizerId, "arch", 5, { archivedAt: new Date() });
  const published = await organizer("live", 12);
  await addEvent(published.organizerId, "live-draft", 5);
  await addEvent(published.organizerId, "live-pub", 5, { status: "PUBLISHED" });
  await tick();
  for (const o of [fresh, archived, published]) assert.equal((await intents(o.organizerId, "publish")).length, 0);
});

test("checking is throttled to once every ten minutes unless forced", async () => {
  await runOrganizerNudgeTick(Date.now(), { force: true });
  assert.equal(await runOrganizerNudgeTick(Date.now() + 60_000), 0);
});
