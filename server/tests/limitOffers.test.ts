import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { activatePurchasedPlan, applyPlanPurchaseRefund } from "../src/lib/planPurchaseSettlement";
import { getOrganizerEntitlement } from "../src/lib/entitlementService";
import { runOrganizerStockAlertTick } from "../src/lib/organizerAlerts";

// What an organizer is offered when a plan limit stops them, and the Growth purchases that keep 5 events.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const paymentIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    for (const id of organizerIds) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE payload->>'organizerId' = ${id})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE payload->>'organizerId' = ${id}`;
    }
    const addOns = await prisma.addOnPurchase.findMany({ where: { organizerId: { in: organizerIds } }, select: { paymentId: true } });
    await prisma.addOnPurchase.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: addOns.map((a) => a.paymentId).filter((id): id is string => Boolean(id)) } } });
    await cleanupOrganizers(organizerIds);
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const call = async (method: string, path: string, token: string, body?: unknown) => {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `limit-offers-${Math.random()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

async function newOrganizer(label: string, planId: string) {
  const org = await bootstrapOrganizer(baseUrl, `limit-offers-${label}`, ts);
  organizerIds.push(org.organizerId);
  await prisma.subscription.updateMany({ where: { organizerId: org.organizerId }, data: { planId, status: "active", currentPeriodEnd: planId === "plan-free" ? null : new Date(Date.now() + 200 * 86_400_000) } });
  const offer = (query: string, token = org.token) => call("GET", `/api/organizer/subscription/${org.organizerId}/limit-offer?${query}`, token);
  return { ...org, offer };
}

const addStalls = (exhibitionId: string, count: number) =>
  prisma.stall.createMany({ data: Array.from({ length: count }, (_, i) => ({ exhibitionId, code: `LO-${i}` })) });

async function sellTickets(exhibitionId: string, userId: string, quantity: number, key: string) {
  const event = await prisma.event.findFirstOrThrow({ where: { exhibition: { id: exhibitionId } }, select: { id: true } });
  const type = await prisma.eventTicketType.findFirstOrThrow({ where: { eventId: event.id } });
  const pricing = await prisma.pricingVersion.findFirstOrThrow();
  const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, pricingVersionId: pricing.id, provider: "mock", providerOrderId: `limit-offers-${key}-${ts}` } });
  paymentIds.push(payment.id);
  const order = await prisma.eventTicketOrder.create({ data: { eventId: event.id, userId, paymentId: payment.id, quantity, subtotal: 0, totalAmount: 0, status: "PAID" } });
  await prisma.eventTicketReservation.create({ data: { eventTicketTypeId: type.id, eventId: event.id, userId, attendeeName: "Buyer", attendeeEmail: `limit-offers-${ts}@example.com`, quantity, unitPrice: 0, status: "CONVERTED", expiresAt: new Date(Date.now() - 1000), orderId: order.id } });
  return event.id;
}

test("a full stall limit is answered with what to ask, and the offer is the smallest pack and the cheapest plan that fit", async () => {
  const org = await newOrganizer("stalls", "plan-basic");
  await addStalls(org.firstExhibitionId, 50);

  const refused = await call("POST", `/api/exhibitions/${org.firstExhibitionId}/stalls`, org.token, { size: "3x3", price: 1000 });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.deepEqual(
    [refused.body.error.code, refused.body.error.resource, refused.body.error.currentUsage, refused.body.error.needed, refused.body.error.organizerId],
    ["PLAN_LIMIT_EXCEEDED", "stall", 50, 51, org.organizerId],
  );

  const { body } = await org.offer("resource=stall&needed=51");
  assert.deepEqual([body.offer.currentUsage, body.offer.limit, body.offer.planName, body.offer.canPurchase], [50, 50, "Basic", true]);
  assert.deepEqual([body.offer.addOn.kind, body.offer.addOn.packs, body.offer.addOn.quantity, body.offer.addOn.amount], ["STALLS", 1, 25, 2999]);
  // Their first Growth event costs nothing while the launch offer runs, so nobody is sent to a plan that costs money.
  assert.deepEqual([body.offer.plan.code, body.offer.plan.amount, body.offer.plan.stallLimit], ["growth", 0, 500]);
  const settings = await prisma.launchOfferSettings.findUnique({ where: { id: "singleton" } });
  await prisma.launchOfferSettings.upsert({ where: { id: "singleton" }, update: { firstGrowthFree: false }, create: { id: "singleton", firstGrowthFree: false, annualLaunchDeadline: new Date("2027-03-31T18:29:59.999Z") } });
  try {
    const paid = (await org.offer("resource=stall")).body.offer.plan;
    assert.deepEqual([paid.code, paid.stallLimit], ["starter", 150]);
  } finally {
    if (settings) await prisma.launchOfferSettings.update({ where: { id: "singleton" }, data: { firstGrowthFree: settings.firstGrowthFree } });
    else await prisma.launchOfferSettings.delete({ where: { id: "singleton" } });
  }

  // 40 at once needs two packs; 200 is more than packs or Starter can give.
  assert.equal((await org.offer("resource=stall&needed=90")).body.offer.addOn.packs, 2);
  const many = (await org.offer("resource=stall&needed=250")).body.offer;
  assert.equal(many.addOn, null);
  assert.equal(many.plan.code, "growth");

  // Extra stalls raise the exhibitor limit too, and what is offered can really be bought and lifts the limit.
  assert.equal((await org.offer("resource=exhibitor")).body.offer.addOn.kind, "STALLS");
  const started = await call("POST", `/api/organizer/subscription/${org.organizerId}/add-ons`, org.token, { kind: "STALLS", packs: 1 });
  assert.equal(started.status, 201, JSON.stringify(started.body));
  assert.equal((await call("POST", `/api/payments/${started.body.payment.id}/mock-complete`, org.token, { outcome: "success" })).status, 200);
  const again = await call("POST", `/api/exhibitions/${org.firstExhibitionId}/stalls`, org.token, { size: "3x3", price: 1000 });
  assert.equal(again.status, 201, JSON.stringify(again.body));
});

test("only a person who can buy sees prices; the others see who to ask; outsiders see nothing", async () => {
  const org = await newOrganizer("roles", "plan-basic");
  const stranger = await newOrganizer("stranger", "plan-basic");
  const helper = await signupUser(baseUrl, `limit-offers-helper-${ts}@example.com`, "Limit Helper", "visitor");
  await prisma.organizerMembership.create({ data: { organizerId: org.organizerId, userId: helper.userId, role: "operations", status: "active" } });

  const seen = await org.offer("resource=team_member", helper.token);
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  assert.deepEqual([seen.body.offer.canPurchase, seen.body.offer.addOn, seen.body.offer.plan], [false, null, null]);
  const owner = await prisma.user.findUniqueOrThrow({ where: { id: org.userId }, select: { fullName: true } });
  assert.deepEqual(seen.body.offer.askNames, [owner.fullName]);

  assert.equal((await org.offer("resource=stall", stranger.token)).status, 403);
  assert.equal((await org.offer("resource=money")).status, 400);
  const theirEvent = await prisma.event.findFirstOrThrow({ where: { organizerId: stranger.organizerId }, select: { id: true } });
  assert.equal((await org.offer(`resource=visitor&eventId=${theirEvent.id}`)).status, 404);
});

test("another event: an exhibition organizer is never sent to a plan without stalls", async () => {
  const org = await newOrganizer("events", "plan-free");
  const withStalls = (await org.offer("resource=exhibition&needsStalls=true")).body.offer;
  assert.equal(withStalls.addOn, null);
  assert.equal(withStalls.plan.code, "growth_annual", "one more exhibition at the same time needs a plan for several");

  // The same organizer with no exhibition running and one conference: the Events plan fits.
  await prisma.exhibition.updateMany({ where: { organizerId: org.organizerId }, data: { status: "completed" } });
  assert.equal((await org.offer("resource=exhibition&needed=2")).body.offer.plan.code, "events_monthly");
  assert.equal((await org.offer("resource=exhibition&needed=2&needsStalls=true")).body.offer.plan.code, "growth_annual");

  const annual = await newOrganizer("annual", "plan-growth-annual");
  assert.equal((await annual.offer("resource=exhibition&needed=13&needsStalls=true")).body.offer.addOn.kind, "ANNUAL_EVENT");
});

test("attendees: the event's own count and limit, the offer for it, and one alert at 80% and one when full", async () => {
  const org = await newOrganizer("attendees", "plan-basic");
  const tick = () => runOrganizerStockAlertTick(new Date(), { force: true, organizerId: org.organizerId });
  const alerts = async () => (await prisma.$queryRaw<Array<{ title: string; url: string }>>`
    SELECT payload->>'title' AS title, payload->>'actionUrl' AS url FROM notification_intents
     WHERE payload->>'organizerId' = ${org.organizerId} AND entity_type = 'Event' AND event_type = 'ORGANIZER_TICKETS_LOW' ORDER BY created_at`);

  const eventId = await sellTickets(org.firstExhibitionId, org.userId, 799, "a");
  await prisma.event.update({ where: { id: eventId }, data: { startDate: new Date(Date.now() + 86_400_000), endDate: new Date(Date.now() + 2 * 86_400_000) } });
  await tick();
  assert.equal((await alerts()).length, 0, "79.9% is quiet");
  await sellTickets(org.firstExhibitionId, org.userId, 1, "b");
  await tick();
  await tick();
  assert.equal((await alerts()).length, 1);
  assert.match((await alerts())[0].title, /is close to its attendee limit$/);
  assert.equal((await alerts())[0].url, `/organizer/exhibitions/${org.firstExhibitionId}/tickets`);
  await sellTickets(org.firstExhibitionId, org.userId, 200, "c");
  await tick();
  assert.match((await alerts())[1].title, /has reached its attendee limit$/);

  const { offer } = (await org.offer(`resource=visitor&eventId=${eventId}`)).body;
  assert.deepEqual([offer.currentUsage, offer.limit, offer.event.id], [1000, 1000, eventId]);
  assert.deepEqual([offer.addOn.kind, offer.addOn.quantity, offer.addOn.amount, offer.plan.code], ["ATTENDEES", 500, 2499, "growth"]);

  const mine = (await call("GET", "/api/organizer/subscription", org.token)).body.subscriptions[0];
  assert.deepEqual([mine.fullestEvent.id, mine.fullestEvent.attendees, mine.fullestEvent.limit, mine.attendeePerEventLimit], [eventId, 1000, 1000, 1000]);
});

test("a Growth purchase sold with 5 events keeps them; a new one gets 1; moving away drops the old limit", async () => {
  const org = await newOrganizer("growth", "plan-free");
  const events = async () => (await getOrganizerEntitlement(org.organizerId)).plan.eventLimit;
  const pricing = await prisma.pricingVersion.findFirstOrThrow();
  const buy = async (planId: string, eventLimitOverride: number | null) => {
    const payment = await prisma.payment.create({ data: { amount: 1, baseAmount: 1, organizerAmount: 0, pricingVersionId: pricing.id, provider: "mock", providerOrderId: `limit-growth-${Math.random()}` } });
    const purchase = await prisma.planPurchase.create({ data: { organizerId: org.organizerId, planId, purchasedByUserId: org.userId, paymentId: payment.id, status: "pending", listPrice: 1, amount: 1, eventLimitOverride } });
    await prisma.$transaction((tx) => activatePurchasedPlan(tx, purchase, new Date()));
    return payment.id;
  };
  await buy("plan-growth", 5);
  assert.equal(await events(), 5);
  const annualPayment = await buy("plan-growth-annual", null);
  assert.equal(await events(), 12);
  // Refunding the newer plan falls back to the older purchase, with what that one was sold with.
  await prisma.$transaction((tx) => applyPlanPurchaseRefund(tx, annualPayment, null));
  assert.equal(await events(), 5);

  const fresh = await newOrganizer("growth-new", "plan-free");
  const sale = await prisma.planPurchase.create({ data: { organizerId: fresh.organizerId, planId: "plan-growth", purchasedByUserId: fresh.userId, status: "pending", listPrice: 1, amount: 0 } });
  await prisma.$transaction((tx) => activatePurchasedPlan(tx, sale, new Date()));
  assert.equal((await getOrganizerEntitlement(fresh.organizerId)).plan.eventLimit, 1);
});
