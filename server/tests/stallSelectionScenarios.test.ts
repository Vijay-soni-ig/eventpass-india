import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";
import { cleanupOrphanPayments, initiatePayment, mockComplete, selectStall } from "./helpers/phase21bFixtures";
import { RESERVATION_EXPIRY_MS } from "../src/lib/stallReservationExpiry";
import { PAYMENT_ABANDONED_MS, releaseAbandonedStallPayments } from "../src/lib/stallRelease";
import { applyPaymentOutcome } from "../src/lib/paymentService";

/** Choosing a stall as an exhibitor: every way it can go besides the straight one. */

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const ts = Date.now();
const MINUTE = 60_000;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrphanPayments();
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

type Exhibitor = Awaited<ReturnType<typeof applyAsExhibitor>>;

async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}/api/exhibitor/participations${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** An exhibition with stalls at the given prices and approved exhibitors. */
async function setUp(label: string, prices: number[], exhibitors = 1) {
  const organizer = await bootstrapOrganizer(baseUrl, `pick-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const stallIds: string[] = [];
  for (const price of prices) {
    const created = await createStall(baseUrl, organizer.token, organizer.firstExhibitionId, price);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    stallIds.push(created.body.stall.id);
  }
  const people: Exhibitor[] = [];
  for (let i = 0; i < exhibitors; i += 1) {
    const person = await applyAsExhibitor(baseUrl, organizer.firstExhibitionId, `pick-${label}-${i}`, ts);
    assert.equal((await approveParticipation(baseUrl, organizer.token, organizer.firstExhibitionId, person.participationId)).status, 200);
    people.push(person);
  }
  return { organizer, exhibitionId: organizer.firstExhibitionId, stallIds, people };
}

const mine = async (person: Exhibitor) => {
  const res = await call(person.token, "GET", "");
  return (res.body.participations as Array<{ id: string; status: string; holdExpiresAt: string | null; freeBooking?: boolean; stalls: Array<{ id: string; status: string }> }>).find((p) => p.id === person.participationId)!;
};
const stallRow = (id: string) => prisma.stall.findUniqueOrThrow({ where: { id } });
const change = (person: Exhibitor, stallId: string) => call(person.token, "POST", `/${person.participationId}/stall`, { stallId, change: true });
const release = (person: Exhibitor) => call(person.token, "DELETE", `/${person.participationId}/stall`);
const agePayment = (paymentId: string, ms: number) => prisma.payment.update({ where: { id: paymentId }, data: { createdAt: new Date(Date.now() - ms) } });

test("a hold that ran out is over in the exhibitor's own bookings too, so they can choose again", async () => {
  const { stallIds: [stall], people: [a] } = await setUp("own-expiry", [5000]);
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, stall)).status, 200);
  await prisma.stall.update({ where: { id: stall }, data: { reservedAt: new Date(Date.now() - RESERVATION_EXPIRY_MS - MINUTE) } });

  // Nobody else has looked at the exhibition since: reading my own bookings is enough.
  const booking = await mine(a);
  assert.equal(booking.status, "approved");
  assert.equal(booking.stalls.length, 0);
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, stall)).status, 200);

  // A second hold that runs out tells the exhibitor again.
  await prisma.stall.update({ where: { id: stall }, data: { reservedAt: new Date(Date.now() - RESERVATION_EXPIRY_MS - 5 * MINUTE) } });
  await mine(a);
  const notices = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM notification_intents WHERE entity_id = ${a.participationId} AND event_type = 'STALL_RESERVATION_EXPIRED'`;
  assert.equal(Number(notices[0].count), 2);
});

test("changing the stall swaps both in one step and keeps the old one when the new one is gone", async () => {
  const { stallIds: [first, second, taken], people: [a, b] } = await setUp("change", [5000, 7000, 9000], 2);
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, first)).status, 200);
  assert.equal((await selectStall(baseUrl, b.token, b.participationId, taken)).status, 200);

  // Without saying so, a second reservation is still refused.
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, second)).status, 409);

  const lost = await change(a, taken);
  assert.equal(lost.status, 409);
  assert.equal((await stallRow(first)).exhibitionExhibitorId, a.participationId, "the old stall stays reserved");

  const swapped = await change(a, second);
  assert.equal(swapped.status, 200, JSON.stringify(swapped.body));
  assert.equal((await stallRow(first)).status, "available");
  assert.equal((await stallRow(first)).exhibitionExhibitorId, null);
  const booking = await mine(a);
  assert.equal(booking.status, "stall_reserved");
  assert.deepEqual(booking.stalls.map((s) => s.id), [second]);

  assert.equal((await change(a, second)).status, 409, "the stall they already have");
  const paid = await initiatePayment(baseUrl, a.token, a.participationId);
  assert.equal(paid.status, 201);
  assert.equal(Number(paid.body.payment.baseAmount), 7000, "the new stall's price");
});

test("two exhibitors changing to the same stall at once: one gets it, the other keeps their own", async () => {
  const { stallIds: [s1, s2, wanted], people: [a, b] } = await setUp("change-race", [5000, 5000, 9000], 2);
  await selectStall(baseUrl, a.token, a.participationId, s1);
  await selectStall(baseUrl, b.token, b.participationId, s2);
  const results = await Promise.all([change(a, wanted), change(b, wanted)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const owned = await prisma.stall.findMany({ where: { exhibitionExhibitorId: { in: [a.participationId, b.participationId] } } });
  assert.equal(owned.length, 2, "one stall each, never two");
  assert.equal(new Set(owned.map((s) => s.exhibitionExhibitorId)).size, 2);
});

test("two exhibitors swapping into each other's stall never deadlock or lose a stall", async () => {
  const { stallIds: [s1, s2], people: [a, b] } = await setUp("cross", [5000, 5000], 2);
  await selectStall(baseUrl, a.token, a.participationId, s1);
  await selectStall(baseUrl, b.token, b.participationId, s2);
  const results = await Promise.all([change(a, s2), change(b, s1)]);
  assert.deepEqual(results.map((r) => r.status), [409, 409]);
  assert.equal((await stallRow(s1)).exhibitionExhibitorId, a.participationId);
  assert.equal((await stallRow(s2)).exhibitionExhibitorId, b.participationId);
});

test("the same exhibitor reserving two stalls from two tabs ends with one, and is told the truth", async () => {
  const { stallIds: [s1, s2], people: [a] } = await setUp("two-tabs", [5000, 5000]);
  const results = await Promise.all([selectStall(baseUrl, a.token, a.participationId, s1), selectStall(baseUrl, a.token, a.participationId, s2)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.match(results.find((r) => r.status === 409)!.body.error, /already hold a stall/i);
  assert.equal(await prisma.stall.count({ where: { exhibitionExhibitorId: a.participationId } }), 1);
});

test("releasing the stall gives it back and keeps the approval", async () => {
  const { stallIds: [stall], people: [a, b] } = await setUp("release", [5000], 2);
  await selectStall(baseUrl, a.token, a.participationId, stall);
  assert.equal((await call(b.token, "DELETE", `/${a.participationId}/stall`)).status, 404, "not someone else's");
  assert.equal((await release(a)).status, 200);
  assert.equal((await mine(a)).status, "approved");
  assert.equal((await stallRow(stall)).status, "available");
  assert.equal((await release(a)).status, 409, "nothing left to release");
  assert.equal((await selectStall(baseUrl, b.token, b.participationId, stall)).status, 200);
});

test("a started payment does not trap the exhibitor: they can still change or release, and a late payment is refunded", async () => {
  const { stallIds: [s1, s2], people: [a] } = await setUp("change-paying", [5000, 7000]);
  await selectStall(baseUrl, a.token, a.participationId, s1);
  const started = await initiatePayment(baseUrl, a.token, a.participationId);
  assert.equal(started.status, 201);
  const swapped = await change(a, s2);
  assert.equal(swapped.status, 200, JSON.stringify(swapped.body));
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: started.body.payment.id } })).status, "cancelled");
  assert.equal((await stallRow(s1)).status, "available");

  // The old checkout was still open somewhere and gets paid: money recorded, refund asked for, no stall sold.
  const late = await applyPaymentOutcome(started.body.payment.id, "paid", { providerPaymentId: `late-${ts}` });
  assert.equal("requiresRefund" in late && late.requiresRefund, true);
  assert.equal((await stallRow(s1)).status, "available");
  assert.equal((await mine(a)).status, "stall_reserved");
});

test("a confirmed stall can be neither changed nor released", async () => {
  const { stallIds: [s1, s2], people: [a] } = await setUp("confirmed", [5000, 7000]);
  await selectStall(baseUrl, a.token, a.participationId, s1);
  const started = await initiatePayment(baseUrl, a.token, a.participationId);
  assert.equal((await mockComplete(baseUrl, a.token, started.body.payment.id, "success")).status, 200);
  assert.equal((await change(a, s2)).status, 409);
  assert.equal((await release(a)).status, 409);
  assert.equal((await stallRow(s1)).status, "sold");
});

test("a payment nobody finished gives the stall back after an hour", async () => {
  const { exhibitionId, stallIds: [stall], people: [a, b] } = await setUp("abandoned", [5000], 2);
  await selectStall(baseUrl, a.token, a.participationId, stall);
  const started = await initiatePayment(baseUrl, a.token, a.participationId);
  await agePayment(started.body.payment.id, PAYMENT_ABANDONED_MS - 5 * MINUTE);
  await releaseAbandonedStallPayments({ exhibitionId });
  assert.equal((await stallRow(stall)).status, "reserved", "still theirs within the hour");

  await agePayment(started.body.payment.id, PAYMENT_ABANDONED_MS + MINUTE);
  await releaseAbandonedStallPayments({ exhibitionId });
  assert.equal((await stallRow(stall)).status, "available");
  assert.equal((await mine(a)).status, "approved");
  assert.equal((await selectStall(baseUrl, b.token, b.participationId, stall)).status, 200);
});

test("a payment the gateway may already hold money for never loses its stall", async () => {
  const { exhibitionId, stallIds: [stall], people: [a] } = await setUp("captured", [5000]);
  await selectStall(baseUrl, a.token, a.participationId, stall);
  const started = await initiatePayment(baseUrl, a.token, a.participationId);
  await agePayment(started.body.payment.id, PAYMENT_ABANDONED_MS + MINUTE);
  for (const answer of [async () => [{ status: "captured" }], async () => [{ status: "authorized" }], async () => { throw new Error("gateway down"); }]) {
    await releaseAbandonedStallPayments({ exhibitionId, lookUp: answer as never });
    assert.equal((await stallRow(stall)).status, "reserved");
    assert.equal((await mine(a)).status, "payment_pending");
  }
  await releaseAbandonedStallPayments({ exhibitionId, lookUp: (async () => [{ status: "failed" }]) as never });
  assert.equal((await stallRow(stall)).status, "available");
});

test("a failed payment leaves at least 15 minutes to try again", async () => {
  const { stallIds: [stall], people: [a] } = await setUp("failed-late", [5000]);
  await selectStall(baseUrl, a.token, a.participationId, stall);
  const started = await initiatePayment(baseUrl, a.token, a.participationId);
  await prisma.stall.update({ where: { id: stall }, data: { reservedAt: new Date(Date.now() - RESERVATION_EXPIRY_MS - 10 * MINUTE) } });
  await mockComplete(baseUrl, a.token, started.body.payment.id, "failure");
  const booking = await mine(a);
  assert.equal(booking.status, "stall_reserved");
  const left = new Date(booking.holdExpiresAt!).getTime() - Date.now();
  assert.ok(left > 14 * MINUTE && left <= 15 * MINUTE, `${left}`);
  assert.equal((await initiatePayment(baseUrl, a.token, a.participationId)).status, 201);
});

test("a free stall is confirmed without a payment, and can be given back", async () => {
  const { stallIds: [free], people: [a, b] } = await setUp("free", [0], 2);
  await selectStall(baseUrl, a.token, a.participationId, free);
  const prepared = await initiatePayment(baseUrl, a.token, a.participationId);
  assert.equal(prepared.status, 201, JSON.stringify(prepared.body));
  assert.equal(prepared.body.free, true);
  assert.equal(prepared.body.order, null);
  assert.equal((await mine(a)).status, "payment_pending", "nothing is confirmed until they say so");
  const again = await initiatePayment(baseUrl, a.token, a.participationId);
  assert.equal(again.body.free, true, "coming back later resumes it");

  assert.equal((await call(b.token, "POST", `/${a.participationId}/confirm-free`)).status, 404);
  assert.equal((await call(a.token, "POST", `/${a.participationId}/confirm-free`)).status, 200);
  const booking = await mine(a);
  assert.equal(booking.status, "confirmed");
  assert.equal(booking.freeBooking, true);
  assert.equal((await stallRow(free)).status, "sold");
  assert.equal((await call(a.token, "GET", `/${a.participationId}/pass`)).status, 200);

  assert.equal((await call(a.token, "PATCH", `/${a.participationId}/cancel`)).status, 200);
  assert.equal((await stallRow(free)).status, "available");
  assert.equal((await call(a.token, "GET", `/${a.participationId}/pass`)).status, 409, "the pass is no longer valid");
});

test("a booking with something to pay can not be confirmed as free", async () => {
  const { stallIds: [stall], people: [a] } = await setUp("not-free", [5000]);
  await selectStall(baseUrl, a.token, a.participationId, stall);
  await initiatePayment(baseUrl, a.token, a.participationId);
  assert.equal((await call(a.token, "POST", `/${a.participationId}/confirm-free`)).status, 409);
  assert.equal((await mine(a)).status, "payment_pending");
  assert.equal((await call(a.token, "PATCH", `/${a.participationId}/cancel`)).status, 409, "and a paid route is not a free one");
});

test("no stall can be reserved, queued for or paid once the event is over or cancelled", async () => {
  const { exhibitionId, stallIds: [s1, s2], people: [a, b] } = await setUp("over", [5000, 5000], 2);
  await selectStall(baseUrl, b.token, b.participationId, s2);
  const { eventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } });
  const past = new Date(Date.now() - 3 * 24 * 60 * MINUTE);
  await prisma.event.update({ where: { id: eventId! }, data: { startDate: past, endDate: past } });
  const reserve = await selectStall(baseUrl, a.token, a.participationId, s1);
  assert.equal(reserve.status, 409);
  assert.match(reserve.body.error, /over/i);
  assert.equal((await call(a.token, "POST", `/${a.participationId}/waitlist`, { stallId: s2 })).status, 409);
  assert.equal((await initiatePayment(baseUrl, b.token, b.participationId)).status, 409);

  await prisma.event.update({ where: { id: eventId! }, data: { startDate: null, endDate: null, status: "CANCELLED" } });
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, s1)).status, 409);
});

test("an event that is not public any more still lets its approved exhibitors choose, map or list", async () => {
  const { exhibitionId, stallIds: [cheap, dear, held], people: [a, b] } = await setUp("unlisted", [4000, 9000, 6000], 2);
  await prisma.stall.update({ where: { id: held }, data: { heldForId: a.participationId, heldUntil: null } });
  const { eventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } });
  await prisma.event.update({ where: { id: eventId! }, data: { visibility: "private" } });

  const list = await call(a.token, "GET", `/${a.participationId}/stalls`);
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.stalls.map((s: { id: string }) => s.id), [held, cheap, dear], "theirs first, then cheapest");
  assert.equal(list.body.stalls[0].heldForYou, true);
  assert.equal("heldForId" in list.body.stalls[0], false);
  const other = await call(b.token, "GET", `/${b.participationId}/stalls`);
  assert.deepEqual(other.body.stalls.map((s: { id: string }) => s.id), [cheap, dear], "a stall held for someone else is not offered");
  assert.equal((await call(b.token, "GET", `/${a.participationId}/stalls`)).status, 404);
});

test("a waitlist offer moves on when the exhibitor takes another stall, cancels, or is cancelled", async () => {
  const { organizer, exhibitionId, stallIds: [wanted, other], people: [holder, first, second] } = await setUp("offer-moves", [5000, 6000], 3);
  await selectStall(baseUrl, holder.token, holder.participationId, wanted);
  for (const person of [first, second]) assert.equal((await call(person.token, "POST", `/${person.participationId}/waitlist`, { stallId: wanted })).status, 201);
  await release(holder);
  assert.equal((await stallRow(wanted)).heldForId, first.participationId, "releasing a stall offers it to the next in line at once");

  assert.equal((await selectStall(baseUrl, first.token, first.participationId, other)).status, 200);
  assert.equal((await stallRow(wanted)).heldForId, second.participationId, "the offer they did not take goes to the next");

  const cancelled = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/exhibitors/${second.participationId}/cancel`, { method: "PATCH", headers: { Authorization: `Bearer ${organizer.token}` } });
  assert.equal(cancelled.status, 200);
  assert.equal((await stallRow(wanted)).heldForId, null, "nobody is kept waiting for a cancelled exhibitor");
});

test("an approved exhibitor who has not chosen a stall can cancel, and what was held for them is freed", async () => {
  const { stallIds: [stall], people: [a] } = await setUp("withdraw", [5000], 1);
  await prisma.stall.update({ where: { id: stall }, data: { heldForId: a.participationId, heldUntil: new Date(Date.now() + 86_400_000) } });
  assert.equal((await call(a.token, "PATCH", `/${a.participationId}/cancel`)).status, 200);
  assert.equal((await mine(a)).status, "cancelled");
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: stall } })).heldForId, null);
});

test("someone who cancelled by mistake can apply again; a rejected exhibitor can not", async () => {
  const { organizer, exhibitionId, stallIds: [stall], people: [a, b] } = await setUp("again", [5000], 2);
  await selectStall(baseUrl, a.token, a.participationId, stall);
  assert.equal((await call(a.token, "PATCH", `/${a.participationId}/cancel`)).status, 200);
  const again = await call(a.token, "POST", "", { exhibitionId });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.equal(again.body.participation.id, a.participationId);
  assert.equal((await mine(a)).status, "applied");
  assert.equal((await selectStall(baseUrl, a.token, a.participationId, stall)).status, 400, "the organizer decides again");
  const notices = async (type: string) => Number((await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*) FROM notification_intents WHERE entity_id = ${a.participationId} AND event_type = ${type}`)[0].count);
  assert.equal(await notices("EXHIBITOR_APPLICATION_SUBMITTED"), 1, "the organizer hears about the new application");
  assert.equal((await approveParticipation(baseUrl, organizer.token, exhibitionId, a.participationId)).status, 200);
  assert.equal(await notices("EXHIBITOR_APPLICATION_APPROVED"), 2, "and the exhibitor about the new approval");

  await prisma.exhibitionExhibitor.update({ where: { id: b.participationId }, data: { status: "rejected" } });
  assert.equal((await call(b.token, "POST", "", { exhibitionId })).status, 409);
});
