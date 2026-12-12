import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

// The exhibitor dashboard shows one business (the one picked in the selector). Its bookings and stall payments
// now ask for that business only; without ?businessId= the lists still cover every business, as before.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const get = (path: string, token: string) => fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}` } });

test("someone in two businesses can narrow bookings and payments to one, and only to their own", async () => {
  const org = await bootstrapOrganizer(baseUrl, "biz-filter-org", ts);
  organizerIds.push(org.organizerId);
  const first = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "biz-filter-a", ts);
  const second = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "biz-filter-b", ts);
  const businessA = (await prisma.exhibitorBusiness.findFirstOrThrow({ where: { ownerId: first.userId } })).id;
  const businessB = (await prisma.exhibitorBusiness.findFirstOrThrow({ where: { ownerId: second.userId } })).id;
  // The first owner is also an admin of the second business.
  await prisma.exhibitorMembership.create({ data: { exhibitorBusinessId: businessB, userId: first.userId, role: "admin", status: "active" } });

  const all = await (await get("/api/exhibitor/participations", first.token)).json();
  assert.deepEqual(new Set(all.participations.map((p: { exhibitorBusinessId: string }) => p.exhibitorBusinessId)), new Set([businessA, businessB]));

  const onlyB = await get(`/api/exhibitor/participations?businessId=${businessB}`, first.token);
  assert.equal(onlyB.status, 200);
  const onlyBBody = await onlyB.json();
  assert.deepEqual(onlyBBody.participations.map((p: { id: string }) => p.id), [second.participationId]);

  const paymentsB = await get(`/api/exhibitor/participations/payments?businessId=${businessB}`, first.token);
  assert.equal(paymentsB.status, 200, await paymentsB.clone().text());
  assert.ok((await paymentsB.json()).summary);

  // A business the caller does not belong to is refused, not silently emptied.
  const stranger = await get(`/api/exhibitor/participations?businessId=${businessA}`, second.token);
  assert.equal(stranger.status, 403);
  const strangerPayments = await get(`/api/exhibitor/participations/payments?businessId=${businessA}`, second.token);
  assert.equal(strangerPayments.status, 403);
});
