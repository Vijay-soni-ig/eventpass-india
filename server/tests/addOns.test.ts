import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { finalizeRefundSuccess, requestRefund } from "../src/lib/refundService";

// Add-ons (pricing v2): extra attendees for one event, extra stalls, team
// seats and extra Growth Annual events, bought from ExhibitTix and counted
// only once paid.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const addOns = await prisma.addOnPurchase.findMany({ where: { organizerId: { in: organizerIds } }, select: { id: true, paymentId: true } });
    await prisma.addOnPurchase.deleteMany({ where: { id: { in: addOns.map((a) => a.id) } } });
    const paymentIds = addOns.map((a) => a.paymentId).filter((id): id is string => Boolean(id));
    await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function newOrganizer(label: string, planId: string) {
  const org = await bootstrapOrganizer(baseUrl, `add-ons-${label}`, ts);
  organizerIds.push(org.organizerId);
  const paid = planId !== "plan-free";
  await prisma.subscription.updateMany({ where: { organizerId: org.organizerId }, data: { planId, status: "active", currentPeriodEnd: paid ? new Date(Date.now() + 200 * 86_400_000) : null } });
  return org;
}

function call(method: string, path: string, token: string, body?: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `add-ons-${Math.random()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function json(res: Response) {
  return { status: res.status, body: await res.json() };
}

async function pay(token: string, paymentId: string) {
  const res = await json(await call("POST", `/api/payments/${paymentId}/mock-complete`, token, { outcome: "success" }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

async function entitlement(token: string, organizerId: string) {
  const res = await json(await call("GET", "/api/organizer/subscription", token));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.subscriptions.find((s: { organizer: { id: string } }) => s.organizer.id === organizerId);
}

test("the add-ons offered follow the plan, and the price comes from the server", async () => {
  const { token, organizerId } = await newOrganizer("offers", "plan-basic");
  const res = await json(await call("GET", `/api/organizer/subscription/${organizerId}/add-ons`, token));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.planCode, "basic");
  const byKind = Object.fromEntries(res.body.offers.map((o: { kind: string }) => [o.kind, o]));
  assert.deepEqual(Object.keys(byKind).sort(), ["ATTENDEES", "SEAT", "STALLS"]);
  assert.equal(byKind.STALLS.unitPrice, 2999);
  assert.equal(byKind.STALLS.packSize, 25);
  // Basic has 50 stalls and packs can take it to 100: two packs of 25.
  assert.equal(byKind.STALLS.packsLeft, 2);
  assert.equal(byKind.ATTENDEES.unitPrice, 2499);

  // A price in the body is refused, not used.
  const forged = await json(await call("POST", `/api/organizer/subscription/${organizerId}/add-ons`, token, { kind: "STALLS", packs: 1, amount: 1 }));
  assert.equal(forged.status, 400);
});

test("extra stalls count only after payment, never past the cap, and stop counting when refunded", async () => {
  const { token, organizerId } = await newOrganizer("stalls", "plan-basic");
  const before = await entitlement(token, organizerId);
  const stallLimit = (u: { usage: Array<{ resource: string; limit: number | null }> }) => u.usage.find((x) => x.resource === "stall")?.limit;
  assert.equal(stallLimit(before), 50);

  const tooMany = await json(await call("POST", `/api/organizer/subscription/${organizerId}/add-ons`, token, { kind: "STALLS", packs: 3 }));
  assert.equal(tooMany.status, 409, JSON.stringify(tooMany.body));
  assert.equal(tooMany.body.code, "ADD_ON_CAP_REACHED");

  const started = await json(await call("POST", `/api/organizer/subscription/${organizerId}/add-ons`, token, { kind: "STALLS", packs: 2 }));
  assert.equal(started.status, 201, JSON.stringify(started.body));
  assert.equal(started.body.addOn.amount, 5998);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: started.body.payment.id } });
  assert.equal(payment.paymentAccountId, null, "add-on money goes to the platform account");
  assert.equal(stallLimit(await entitlement(token, organizerId)), 50, "nothing counts before payment");

  // The open purchase holds its place: no third pack while it is pending.
  const whilePending = await json(await call("POST", `/api/organizer/subscription/${organizerId}/add-ons`, token, { kind: "STALLS", packs: 1 }));
  assert.equal(whilePending.status, 409);

  await pay(token, started.body.payment.id);
  assert.equal(stallLimit(await entitlement(token, organizerId)), 100);
  assert.equal(await prisma.auditLog.count({ where: { entityId: organizerId, action: "subscription.add_on_purchased" } }), 1);

  // A duplicate success callback changes nothing.
  await pay(token, started.body.payment.id);
  assert.equal(await prisma.auditLog.count({ where: { entityId: organizerId, action: "subscription.add_on_purchased" } }), 1);

  // Refunded in full: the stalls stop counting.
  const { refund } = await requestRefund({ paymentId: payment.id, reason: "ADMINISTRATIVE", reasonNote: "Test refund", idempotencyKey: `add-on-refund-${ts}`, requestedByUserId: null });
  await finalizeRefundSuccess(refund.id, `rf_${ts}`);
  assert.equal((await prisma.addOnPurchase.findFirstOrThrow({ where: { paymentId: payment.id } })).status, "refunded");
  assert.equal(stallLimit(await entitlement(token, organizerId)), 50);
});

test("extra attendees raise one event's cap only, and need one of the organizer's own events", async () => {
  const { token, organizerId, userId } = await newOrganizer("attendees", "plan-events-monthly");
  const other = await newOrganizer("attendees-other", "plan-events-monthly");
  const makeEvent = async (owner: string, ownerUser: string, title: string) => {
    const event = await prisma.event.create({
      data: {
        organizerId: owner, ownerId: ownerUser, title, eventType: "WORKSHOP", status: "PUBLISHED", visibility: "public",
        startDate: new Date(Date.now() + 5 * 86_400_000), endDate: new Date(Date.now() + 6 * 86_400_000),
        moduleEnablements: { create: { moduleType: "TICKETING", enabled: true } },
      },
    });
    eventIds.push(event.id);
    return event.id;
  };
  const mine = await makeEvent(organizerId, userId, `Add-on workshop ${ts}`);
  const theirs = await makeEvent(other.organizerId, other.userId, `Other workshop ${ts}`);

  const noEvent = await json(await call("POST", `/api/organizer/subscription/${organizerId}/add-ons`, token, { kind: "ATTENDEES", packs: 1 }));
  assert.equal(noEvent.status, 400);
  assert.equal(noEvent.body.code, "EVENT_REQUIRED");
  const notMine = await json(await call("POST", `/api/organizer/subscription/${organizerId}/add-ons`, token, { kind: "ATTENDEES", packs: 1, eventId: theirs }));
  assert.equal(notMine.status, 404, "another organizer's event can't be named");

  // Events plans: 500 per event, packs of 500 up to 2,000 in all, so 3 packs at most.
  const offers = await json(await call("GET", `/api/organizer/subscription/${organizerId}/add-ons`, token));
  assert.equal(offers.body.events.find((e: { id: string }) => e.id === mine).packsLeft, 3);

  const bought = await json(await call("POST", `/api/organizer/subscription/${organizerId}/add-ons`, token, { kind: "ATTENDEES", packs: 1, eventId: mine }));
  assert.equal(bought.status, 201, JSON.stringify(bought.body));
  assert.equal(bought.body.addOn.amount, 999);
  await pay(token, bought.body.payment.id);

  const { eventAttendeeExtras } = await import("../src/lib/addOnSettlement");
  assert.equal(await eventAttendeeExtras(prisma, organizerId, mine), 500);
  const secondEvent = await makeEvent(organizerId, userId, `Second workshop ${ts}`);
  assert.equal(await eventAttendeeExtras(prisma, organizerId, secondEvent), 0, "another event keeps the plain cap");

  // Only the owner buys add-ons.
  const visitorSignup = await fetch(`${baseUrl}/api/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `add-ons-v-${ts}` }, body: JSON.stringify({ email: `add-ons-visitor-${ts}@example.com`, password: "TestPassword123!", fullName: "Add-on Visitor", userType: "visitor" }) }).then((r) => r.json());
  const stranger = await call("POST", `/api/organizer/subscription/${organizerId}/add-ons`, visitorSignup.token, { kind: "SEAT", packs: 1 });
  assert.ok([403, 404].includes(stranger.status), `got ${stranger.status}`);
  await prisma.user.delete({ where: { id: visitorSignup.user.id } });
});

test("an add-on bought in the last 14 days comes off the next plan upgrade, once", async () => {
  const { token, organizerId } = await newOrganizer("credit", "plan-free");
  const seat = await json(await call("POST", `/api/organizer/subscription/${organizerId}/add-ons`, token, { kind: "SEAT", packs: 1 }));
  assert.equal(seat.status, 201, JSON.stringify(seat.body));
  await pay(token, seat.body.payment.id);

  const plans = await json(await call("GET", `/api/organizer/subscription/${organizerId}/plans`, token));
  const monthly = plans.body.plans.find((p: { code: string }) => p.code === "events_monthly");
  assert.equal(monthly.addOnCreditAmount, 499);
  assert.equal(monthly.amount, 1999 - 499);

  const purchase = await json(await call("POST", `/api/organizer/subscription/${organizerId}/purchase`, token, { planCode: "events_monthly" }));
  assert.equal(purchase.status, 201, JSON.stringify(purchase.body));
  assert.equal(purchase.body.purchase.amount, 1500);
  assert.ok(await prisma.addOnPurchase.findFirst({ where: { organizerId, creditedToPlanPurchaseId: purchase.body.purchase.id } }), "the credit is taken by this purchase");

  const again = await json(await call("GET", `/api/organizer/subscription/${organizerId}/plans`, token));
  assert.equal(again.body.plans.find((p: { code: string }) => p.code === "events_yearly").addOnCreditAmount, 0, "the same add-on can't be credited twice");
});
