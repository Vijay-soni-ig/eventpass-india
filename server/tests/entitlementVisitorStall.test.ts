import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, createStall, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await cleanupOrphanFreePayments();
  await stop();
  await prisma.$disconnect();
});

// -------- Stalls --------

// Test — stall boundary + over-limit.
test("Free allows exactly 20 stalls, blocks the 21st", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "stall-boundary", ts);
  organizerIds.push(organizerId);

  for (let i = 0; i < 19; i++) {
    const r = await createStall(baseUrl, token, firstExhibitionId);
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  const stall20 = await createStall(baseUrl, token, firstExhibitionId);
  assert.equal(stall20.status, 201, JSON.stringify(stall20.body));

  const stall21 = await createStall(baseUrl, token, firstExhibitionId);
  assert.equal(stall21.status, 409, JSON.stringify(stall21.body));
  assert.equal(stall21.body.error.code, "PLAN_LIMIT_EXCEEDED");
  assert.equal(stall21.body.error.resource, "stall");
  assert.equal(stall21.body.error.currentUsage, 20);
  assert.equal(stall21.body.error.limit, 20);

  const count = await prisma.stall.count({ where: { exhibition: { organizerId } } });
  assert.equal(count, 20);
});

// Test — nested-array stall creation (during exhibition creation) is also checked, as a batch.
test("creating an exhibition with more stalls than the plan allows is rejected atomically (none created)", async () => {
  const email = `phase20c-stall-nested-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "testpass123", fullName: "Phase20C Stall Nested", userType: "exhibitor" }),
  }).then((r) => r.json());

  const stalls = Array.from({ length: 26 }, (_, i) => ({ price: 1000 + i }));
  const res = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${signup.token}` },
    body: JSON.stringify({
      name: "Too Many Stalls",
      status: "live",
      visibility: "public",
      venue: "Test Venue",
      city: "Test City",
      startDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      endDate: new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10),
      ticketTypes: [],
      stalls,
    }),
  });
  const body = await res.json();
  assert.equal(res.status, 409, JSON.stringify(body));
  assert.equal(body.error.code, "PLAN_LIMIT_EXCEEDED");
  assert.equal(body.error.resource, "stall");

  // The exhibition-creation TRANSACTION must have been rolled back — no
  // exhibition, no stalls. The organizer/subscription bootstrap itself is a
  // separate, already-committed step (resolveOrganizerId runs before the
  // entitlement-checked transaction even starts — this is how organizer
  // bootstrap has always worked, not something this phase changed), so it
  // is queued for cleanup rather than asserted to not exist.
  const exhibitionCount = await prisma.exhibition.count({ where: { name: "Too Many Stalls" } });
  assert.equal(exhibitionCount, 0);

  const organizer = await prisma.organizer.findUnique({ where: { bootstrappedByUserId: signup.user.id } });
  assert.ok(organizer, "the organizer bootstrap itself must still have succeeded, independent of the rejected exhibition");
  organizerIds.push(organizer.id);
});

// Test — stall-reservation compatibility: entitlement checks don't interfere with the existing race-safe stall-selection flow.
test("existing stall reservation (select/reserve) concurrency is unaffected by entitlement checks", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "stall-reservation-compat", ts);
  organizerIds.push(organizerId);
  const stallRes = await createStall(baseUrl, token, firstExhibitionId, 5000);
  assert.equal(stallRes.status, 201);
  const stallId = stallRes.body.stall.id as string;

  // Approve two exhibitors, have both race for the SAME stall — the
  // existing stall-availability race guard (exhibitorParticipations.ts)
  // must still be the thing that decides the winner, not entitlement logic.
  const { applyAsExhibitor, approveParticipation } = await import("./helpers/entitlementFixtures");
  const a = await applyAsExhibitor(baseUrl, firstExhibitionId, "stall-race-a", ts);
  const b = await applyAsExhibitor(baseUrl, firstExhibitionId, "stall-race-b", ts);
  await approveParticipation(baseUrl, token, firstExhibitionId, a.participationId);
  await approveParticipation(baseUrl, token, firstExhibitionId, b.participationId);

  const select = (exhibitorToken: string, participationId: string) =>
    fetch(`${baseUrl}/api/exhibitor/participations/${participationId}/stall`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${exhibitorToken}` },
      body: JSON.stringify({ stallId }),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

  const [ra, rb] = await Promise.all([select(a.token, a.participationId), select(b.token, b.participationId)]);
  const statuses = [ra.status, rb.status].sort();
  assert.deepEqual(statuses, [200, 409], `stall reservation race must still resolve to exactly one winner: ${JSON.stringify([ra.status, rb.status])}`);
});
