import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, applyAsExhibitor, approveParticipation, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { selectStall, cleanupOrphanPayments } from "./helpers/phase21bFixtures";
import { RESERVATION_EXPIRY_MS } from "../src/lib/stallReservationExpiry";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrphanPayments();
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

type StallRow = {
  id: string;
  code: string | null;
  status: string;
  buyerName: string | null;
  reservation: { forName: string | null; paymentStarted: boolean; expiresAt: string | null } | null;
};
const listStalls = async (token: string, exhibitionId: string) => {
  const res = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/stalls`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, stalls: res.ok ? ((await res.json()).stalls as StallRow[]) : [] };
};

test("the Stalls page list releases lapsed reservations, says who a reservation is for, and sorts by code", async () => {
  const { token, organizerId, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "stalls-list-owner", ts);
  organizerIds.push(organizerId);
  for (const code of ["A-10", "A-2", "B-1", "A-1"]) {
    await prisma.stall.create({ data: { exhibitionId: firstExhibitionId, code, price: 5000 } });
  }
  const a2 = await prisma.stall.findFirstOrThrow({ where: { exhibitionId: firstExhibitionId, code: "A-2" } });

  const exhibitor = await applyAsExhibitor(baseUrl, firstExhibitionId, "stalls-list-x", ts);
  assert.equal((await approveParticipation(baseUrl, token, firstExhibitionId, exhibitor.participationId)).status, 200);
  const select = await selectStall(baseUrl, exhibitor.token, exhibitor.participationId, a2.id);
  assert.equal(select.status, 200, JSON.stringify(select.body));

  const fresh = await listStalls(token, firstExhibitionId);
  assert.equal(fresh.status, 200);
  assert.deepEqual(fresh.stalls.map((s) => s.code), ["A-1", "A-2", "A-10", "B-1"], "A-2 comes before A-10");
  const reserved = fresh.stalls.find((s) => s.id === a2.id)!;
  assert.equal(reserved.status, "reserved");
  const business = await prisma.exhibitionExhibitor.findUniqueOrThrow({ where: { id: exhibitor.participationId }, select: { business: { select: { companyName: true } } } });
  assert.equal(reserved.reservation?.forName, business.business.companyName, "names the exhibitor holding the reservation");
  assert.equal(reserved.reservation?.paymentStarted, false);
  const { reservedAt } = await prisma.stall.findUniqueOrThrow({ where: { id: a2.id }, select: { reservedAt: true } });
  assert.equal(reserved.reservation?.expiresAt, new Date(reservedAt!.getTime() + RESERVATION_EXPIRY_MS).toISOString());

  // An hour later with no payment, the stall reads as available again on this page.
  await prisma.stall.update({ where: { id: a2.id }, data: { reservedAt: new Date(Date.now() - RESERVATION_EXPIRY_MS - 60_000) } });
  const lapsed = await listStalls(token, firstExhibitionId);
  const released = lapsed.stalls.find((s) => s.id === a2.id)!;
  assert.equal(released.status, "available");
  assert.equal(released.reservation, null);

  // Another organizer cannot read them.
  const other = await bootstrapOrganizer(baseUrl, "stalls-list-other", ts);
  organizerIds.push(other.organizerId);
  assert.equal((await listStalls(other.token, firstExhibitionId)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/exhibitions/${firstExhibitionId}/stalls`)).status, 401);
});
