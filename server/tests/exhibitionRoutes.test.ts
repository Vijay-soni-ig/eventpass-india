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
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `route-${label}-${ts}` },
    body: JSON.stringify({ email: `route-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `Visitor ${label}`, userType: "visitor" }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, headers: { "Content-Type": "application/json", Authorization: `Bearer ${body.token}` } };
}

test("my route: each visitor keeps their own route through a public exhibition, with only its own stalls", async () => {
  const org = await bootstrapOrganizer(baseUrl, "route", ts);
  organizerIds.push(org.organizerId);
  const exhibitionId = org.firstExhibitionId;
  const { eventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } });
  const a1 = await prisma.stall.create({ data: { exhibitionId, code: "A-1", price: 5000 } });
  const a2 = await prisma.stall.create({ data: { exhibitionId, code: "A-2", price: 5000 } });
  const other = await bootstrapOrganizer(baseUrl, "route-other", ts);
  organizerIds.push(other.organizerId);
  const foreign = await prisma.stall.create({ data: { exhibitionId: other.firstExhibitionId, code: "Z-9", price: 5000 } });
  const a = await signup("a");
  const b = await signup("b");
  const url = `${baseUrl}/api/exhibition-routes/${exhibitionId}`;
  const put = (headers: Record<string, string>, stallIds: unknown) => fetch(url, { method: "PUT", headers, body: JSON.stringify({ stallIds }) });

  assert.equal((await fetch(url)).status, 401, "signed-out visitors keep their route in the browser only");
  // A draft is not public: no route, and no sign that it exists.
  await prisma.event.update({ where: { id: eventId! }, data: { status: "DRAFT" } });
  assert.equal((await fetch(url, { headers: a.headers })).status, 404);
  assert.equal((await put(a.headers, [a1.id])).status, 404);

  await prisma.event.update({ where: { id: eventId! }, data: { status: "PUBLISHED", visibility: "public", startDate: new Date("2027-06-01"), endDate: new Date("2027-06-02") } });
  assert.deepEqual(await (await fetch(url, { headers: a.headers })).json(), { stallIds: [], updatedAt: null });

  // Another exhibition's stall and unknown ids are dropped; duplicates count once; the order is kept.
  const saved = await put(a.headers, [a2.id, foreign.id, "not-a-stall", a1.id, a2.id]);
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).stallIds, [a2.id, a1.id]);
  assert.deepEqual((await (await fetch(url, { headers: a.headers })).json()).stallIds, [a2.id, a1.id]);

  // Visitor B sees only their own (empty) route.
  assert.deepEqual((await (await fetch(url, { headers: b.headers })).json()).stallIds, []);

  // The visitor's tickets learn which events have a route, and how long it is; nobody else's show up.
  assert.deepEqual(await (await fetch(`${baseUrl}/api/exhibition-routes/mine`, { headers: a.headers })).json(), { routes: [{ exhibitionId, eventId, stops: 2 }] });
  assert.deepEqual(await (await fetch(`${baseUrl}/api/exhibition-routes/mine`, { headers: b.headers })).json(), { routes: [] });

  assert.equal((await put(a.headers, "a1")).status, 400);
  assert.equal((await put(a.headers, [42])).status, 400);
  assert.equal((await put(a.headers, Array.from({ length: 61 }, (_, i) => `s${i}`))).status, 400);

  // Emptying the route removes it.
  assert.deepEqual((await (await put(a.headers, [])).json()).stallIds, []);
  assert.equal(await prisma.exhibitionRoute.count({ where: { userId: a.id } }), 0);
});
