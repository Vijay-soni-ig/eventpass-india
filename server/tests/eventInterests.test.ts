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
  assert.deepEqual(await first.json(), { interested: true, interestedCount: 1 });
  const again = await fetch(`${baseUrl}/api/event-interests/${eventId}`, { method: "POST", headers: a.headers });
  assert.deepEqual(await again.json(), { interested: true, interestedCount: 1 }, "a double tap counts once");
  const second = await fetch(`${baseUrl}/api/event-interests/${eventId}`, { method: "POST", headers: b.headers });
  assert.deepEqual(await second.json(), { interested: true, interestedCount: 2 });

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
  assert.deepEqual(await removed.json(), { interested: false, interestedCount: 1 });
});
