import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

async function signup(label: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `interest-${label}-${ts}` },
    body: JSON.stringify({ email: `interest-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `Visitor ${label}`, userType: "visitor" }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, headers: { "Content-Type": "application/json", Authorization: `Bearer ${body.token}` } };
}

test("interested: a public event's count, the visitor's own list, and the organizer's follower count", async () => {
  const org = await bootstrapOrganizer(baseUrl, "interest", ts);
  organizerIds.push(org.organizerId);
  const source = await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } });
  const eventId = source.eventId as string;
  const a = await signup("a");
  const b = await signup("b");

  assert.equal((await fetch(`${baseUrl}/api/event-interests/${eventId}`, { method: "POST" })).status, 401, "signed-out visitors cannot");
  // A draft is not public, so it cannot be liked and does not reveal that it exists.
  await prisma.event.update({ where: { id: eventId }, data: { status: "DRAFT" } });
  assert.equal((await fetch(`${baseUrl}/api/event-interests/${eventId}`, { method: "POST", headers: a.headers })).status, 404);

  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED", visibility: "public", startDate: new Date("2027-06-01"), endDate: new Date("2027-06-02") } });
  await prisma.organizer.update({ where: { id: org.organizerId }, data: { publicProfileEnabled: true } });

  const first = await fetch(`${baseUrl}/api/event-interests/${eventId}`, { method: "POST", headers: a.headers });
  assert.deepEqual(await first.json(), { interested: true, choice: "INTERESTED", interestedCount: 1 });
  const again = await fetch(`${baseUrl}/api/event-interests/${eventId}`, { method: "POST", headers: a.headers });
  assert.deepEqual(await again.json(), { interested: true, choice: "INTERESTED", interestedCount: 1 }, "a double tap counts once");
  const second = await fetch(`${baseUrl}/api/event-interests/${eventId}`, { method: "POST", headers: b.headers });
  assert.deepEqual(await second.json(), { interested: true, choice: "INTERESTED", interestedCount: 2 });

  const follow = await fetch(`${baseUrl}/api/organizers/${org.organizerId}/follow`, { method: "POST", headers: a.headers });
  assert.equal(follow.status, 200);

  const detail = (await (await fetch(`${baseUrl}/api/public/events/${eventId}`)).json()) as { event: { interestedCount: number; organizer: { followerCount: number } } };
  assert.equal(detail.event.interestedCount, 2);
  assert.equal(detail.event.organizer.followerCount, 1);
  const list = (await (await fetch(`${baseUrl}/api/public/events?limit=50`)).json()) as { events: Array<{ id: string; interestedCount: number }> };
  assert.equal(list.events.find((event) => event.id === eventId)?.interestedCount, 2);

  const mine = (await (await fetch(`${baseUrl}/api/event-interests/mine`, { headers: a.headers })).json()) as { items: Array<{ event: { id: string } }>; total: number };
  assert.equal(mine.total, 1);
  assert.equal(mine.items[0].event.id, eventId);
  const following = (await (await fetch(`${baseUrl}/api/organizers/following`, { headers: a.headers })).json()) as { organizers: Array<{ id: string; followerCount: number }> };
  assert.deepEqual(following.organizers.map((o) => [o.id, o.followerCount]), [[org.organizerId, 1]]);

  const removed = await fetch(`${baseUrl}/api/event-interests/${eventId}`, { method: "DELETE", headers: b.headers });
  assert.deepEqual(await removed.json(), { interested: false, choice: null, interestedCount: 1 });
});

test("my interests: going, interested and not for me, and only the first two are counted", async () => {
  const org = await bootstrapOrganizer(baseUrl, "choices", ts);
  organizerIds.push(org.organizerId);
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } })).eventId as string;
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED", visibility: "public", startDate: new Date("2027-06-01"), endDate: new Date("2027-06-02") } });
  const v = await signup("choices");
  const say = (choice: string) => fetch(`${baseUrl}/api/event-interests/${eventId}`, { method: "POST", headers: v.headers, body: JSON.stringify({ choice }) });
  const mine = async (query = "") => ((await (await fetch(`${baseUrl}/api/event-interests/mine${query}`, { headers: v.headers })).json()) as { total: number }).total;

  assert.deepEqual(await (await say("GOING")).json(), { interested: true, choice: "GOING", interestedCount: 1 });
  assert.equal(await mine("?choice=GOING"), 1);
  assert.equal(await mine("?choice=INTERESTED"), 0);
  assert.equal(await mine(), 1);

  assert.deepEqual(await (await say("NOT_FOR_ME")).json(), { interested: false, choice: "NOT_FOR_ME", interestedCount: 0 });
  assert.equal(await mine(), 0, "not for me is not in the main list");
  assert.equal(await mine("?choice=NOT_FOR_ME"), 1, "but it can be found and changed");
  const detail = (await (await fetch(`${baseUrl}/api/public/events/${eventId}`)).json()) as { event: { interestedCount: number } };
  assert.equal(detail.event.interestedCount, 0, "never counted for others");
  const picks = (await (await fetch(`${baseUrl}/api/personalization/recommendations?limit=12&includeShown=true`, { headers: v.headers })).json()) as { items: Array<{ eventId: string }> };
  assert.ok(!picks.items.some((item) => item.eventId === eventId), "not suggested again");

  assert.equal((await say("MAYBE")).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/event-interests/mine?choice=MAYBE`, { headers: v.headers })).status, 400);
});

test("stalls for you: confirmed exhibitors that show what the visitor looks for, with the reason", async () => {
  const org = await bootstrapOrganizer(baseUrl, "stalls", ts);
  organizerIds.push(org.organizerId);
  const exhibitionId = org.firstExhibitionId;
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } })).eventId as string;
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED", visibility: "public", startDate: new Date("2027-06-01"), endDate: new Date("2027-06-02") } });
  await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId, moduleType: "EXHIBITORS" } }, create: { eventId, moduleType: "EXHIBITORS", enabled: true }, update: { enabled: true } });
  const add = async (label: string, products: string, status: "confirmed" | "applied", suspended = false) => {
    const owner = await signup(`owner-${label.replace(" ", "-")}`);
    const business = await prisma.exhibitorBusiness.create({ data: { ownerId: owner.id, companyName: label, products, suspended } });
    await prisma.exhibitionExhibitor.create({ data: { exhibitionId, exhibitorBusinessId: business.id, status, confirmedAt: new Date() } });
  };
  await add("Pack Co", "Packing machines, Labels", "confirmed");
  await add("Light Co", "LED lighting", "confirmed");
  await add("Waiting Co", "Packing machines", "applied");
  await add("Stopped Co", "Packing machines", "confirmed", true);

  const v = await signup("looker");
  const read = async () => (await (await fetch(`${baseUrl}/api/event-interests/${eventId}/stalls`, { headers: v.headers })).json()) as { lookingFor: string[]; exhibitors: number; stalls: Array<{ companyName: string; matched: string }> };
  assert.deepEqual(await read(), { lookingFor: [], exhibitors: 2, stalls: [] });

  const save = (body: object) => fetch(`${baseUrl}/api/personalization/preferences`, { method: "PUT", headers: v.headers, body: JSON.stringify(body) });
  assert.equal((await save({ preferredCategoryIds: [], preferredCities: [], lookingFor: ["packing machine", "Packing  Machine"] })).status, 200);
  const got = await read();
  assert.deepEqual(got.lookingFor, ["packing machine"], "the same words are kept once");
  assert.deepEqual(got.stalls.map((s) => [s.companyName, s.matched]), [["Pack Co", "Packing machines"]]);

  // A page that does not know about the list must not wipe it.
  assert.equal((await save({ preferredCategoryIds: [], preferredCities: ["Surat"] })).status, 200);
  assert.equal((await read()).stalls.length, 1);
  assert.equal((await save({ lookingFor: Array.from({ length: 11 }, (_, i) => `thing ${i}`) })).status, 400);

  await prisma.eventModuleEnablement.update({ where: { eventId_moduleType: { eventId, moduleType: "EXHIBITORS" } }, data: { enabled: false } });
  assert.deepEqual((await read()).stalls, [], "nothing when the event has no exhibitors part");
  assert.equal((await fetch(`${baseUrl}/api/event-interests/${eventId}/stalls`)).status, 401);
});

test("clear history: nothing left says who looked, and other people's history is untouched", async () => {
  const org = await bootstrapOrganizer(baseUrl, "history", ts);
  organizerIds.push(org.organizerId);
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } })).eventId as string;
  const a = await signup("hist-a");
  const b = await signup("hist-b");
  await prisma.visitorEventInteraction.createMany({ data: [
    { userId: a.id, eventId, type: "VIEW", sessionId: `sess-a-${ts}`, metadata: { x: 1 } },
    { userId: a.id, eventId, type: "CLICK" },
    { userId: b.id, eventId, type: "VIEW" },
  ] });
  const res = await fetch(`${baseUrl}/api/personalization/history`, { method: "DELETE", headers: a.headers });
  assert.deepEqual(await res.json(), { cleared: 2 });
  assert.equal(await prisma.visitorEventInteraction.count({ where: { OR: [{ userId: a.id }, { sessionId: `sess-a-${ts}` }] } }), 0);
  assert.equal(await prisma.visitorEventInteraction.count({ where: { userId: b.id } }), 1);
  assert.equal(await prisma.visitorEventInteraction.count({ where: { eventId } }), 3, "the event's own totals stay");
  assert.equal((await fetch(`${baseUrl}/api/personalization/history`, { method: "DELETE" })).status, 401);
});
