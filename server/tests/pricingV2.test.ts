import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { assertCanCreateExhibition, EntitlementError } from "../src/lib/entitlementService";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, createExhibition } from "./helpers/entitlementFixtures";

// Pricing v2 (approved 2026-12-13): Basic, Events Monthly and Events Yearly,
// a per-event attendee cap on every plan, and renewing the Events plans.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const eventIds: string[] = [];
const extraUserIds: string[] = [];
const tinyPlanId = `plan-test-tiny-${ts}`;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((o) => o.id) } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.plan.deleteMany({ where: { id: tinyPlanId } });
    if (extraUserIds.length) await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function newOrganizer(label: string) {
  const org = await bootstrapOrganizer(baseUrl, `pricing-v2-${label}`, ts);
  organizerIds.push(org.organizerId);
  return org;
}

function call(method: string, path: string, token: string, body?: unknown, headers: Record<string, string> = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `pricing-v2-${Math.random()}`, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function plans(token: string, organizerId: string) {
  const res = await call("GET", `/api/organizer/subscription/${organizerId}/plans`, token);
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  return body.plans as Array<Record<string, unknown> & { code: string }>;
}

async function buyAndPay(token: string, organizerId: string, planCode: string) {
  const res = await call("POST", `/api/organizer/subscription/${organizerId}/purchase`, token, { planCode });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  const paid = await call("POST", `/api/payments/${body.payment.id}/mock-complete`, token, { outcome: "success" });
  assert.equal(paid.status, 200, JSON.stringify(await paid.json()));
  return body;
}

const subscriptionOf = (organizerId: string) =>
  prisma.subscription.findFirstOrThrow({ where: { organizerId }, include: { plan: true }, orderBy: { createdAt: "desc" } });

test("Basic and the Events plans can be bought; the founding 50% covers Basic but not the Events plans", async () => {
  const { token, organizerId } = await newOrganizer("quotes");
  const list = await plans(token, organizerId);
  assert.deepEqual(list.map((p) => p.code), ["events_monthly", "events_yearly", "basic", "starter", "growth", "growth_annual"]);

  const basic = list.find((p) => p.code === "basic")!;
  assert.equal(basic.listPrice, 4999);
  assert.equal(basic.offerCode, "founding_half_price");
  assert.equal(basic.amount, 2499.5);

  for (const code of ["events_monthly", "events_yearly"]) {
    const plan = list.find((p) => p.code === code)!;
    assert.equal(plan.offerCode, null, `${code} has no launch discount`);
    assert.equal(plan.amount, plan.listPrice);
    assert.equal(plan.claimsFoundingSlot, false);
  }
});

test("Events Monthly lasts one month, renews only in its last week, and a renewal follows on from the current end", async () => {
  const { token, organizerId } = await newOrganizer("renew");
  const before = Date.now();
  await buyAndPay(token, organizerId, "events_monthly");
  const first = await subscriptionOf(organizerId);
  assert.equal(first.plan.code, "events_monthly");
  const days = (first.currentPeriodEnd!.getTime() - before) / 86_400_000;
  assert.ok(days >= 27 && days <= 32, `one month, got ${days} days`);
  assert.equal(await prisma.foundingOrganizer.count({ where: { organizerId } }), 0, "the Events plans don't use a founding slot");

  // Too early to renew.
  const early = (await plans(token, organizerId)).find((p) => p.code === "events_monthly")!;
  assert.equal(early.purchasable, false);
  assert.match(String(early.blockedReason), /renew it from/);
  // The cheaper-or-equal Events plan can't be stacked, but a bigger plan can still be bought.
  assert.equal((await plans(token, organizerId)).find((p) => p.code === "basic")!.purchasable, true);

  // Three days left: renewal opens, and the new month starts where the current one ends.
  const endsAt = new Date(Date.now() + 3 * 86_400_000);
  await prisma.subscription.update({ where: { id: first.id }, data: { currentPeriodEnd: endsAt } });
  await prisma.planPurchase.updateMany({ where: { organizerId, status: "paid" }, data: { periodEnd: endsAt } });
  const open = (await plans(token, organizerId)).find((p) => p.code === "events_monthly")!;
  assert.equal(open.purchasable, true, String(open.blockedReason));
  await buyAndPay(token, organizerId, "events_monthly");

  const renewed = await subscriptionOf(organizerId);
  assert.equal(renewed.plan.code, "events_monthly");
  const expected = new Date(endsAt);
  expected.setUTCMonth(expected.getUTCMonth() + 1);
  assert.equal(renewed.currentPeriodEnd!.getTime(), expected.getTime(), "no paid day is lost");
  const latest = await prisma.planPurchase.findFirstOrThrow({ where: { organizerId, status: "paid" }, orderBy: { paidAt: "desc" } });
  assert.equal(latest.periodStart!.getTime(), endsAt.getTime());
});

test("an Events plan can't create an exhibition, but other plans still can", async () => {
  const { token, organizerId } = await newOrganizer("no-exhibitions");
  const eventsPlan = await prisma.plan.findUniqueOrThrow({ where: { id: "plan-events-yearly" } });
  await prisma.subscription.updateMany({ where: { organizerId }, data: { planId: eventsPlan.id, status: "active", currentPeriodEnd: new Date(Date.now() + 300 * 86_400_000) } });

  await assert.rejects(
    prisma.$transaction((tx) => assertCanCreateExhibition(tx, organizerId)),
    (error: unknown) => error instanceof EntitlementError && error.details.resource === "exhibition" && /Basic or a bigger plan/.test(error.message),
  );
  const refused = await createExhibition(baseUrl, token, "Not on an Events plan");
  assert.equal(refused.status, 409, JSON.stringify(refused.body));

  const basic = await prisma.plan.findUniqueOrThrow({ where: { id: "plan-basic" } });
  await prisma.subscription.updateMany({ where: { organizerId }, data: { planId: basic.id } });
  // The bootstrap exhibition still holds Basic's one event slot; finishing it frees the slot.
  await prisma.exhibition.updateMany({ where: { organizerId }, data: { status: "completed" } });
  const allowed = await createExhibition(baseUrl, token, "On Basic");
  assert.equal(allowed.status, 201, JSON.stringify(allowed.body));
});

test("the plan's attendee cap applies to each event, conferences included, and is never oversold", async () => {
  const { token: organizerToken, organizerId, userId } = await newOrganizer("cap");
  await prisma.plan.create({
    data: {
      id: tinyPlanId, code: `test_tiny_${ts}`, name: "Tiny", billingInterval: "monthly", price: 1, currency: "INR", active: false,
      eventLimit: null, visitorLimit: null, exhibitorLimit: 0, stallLimit: 0, teamMemberLimit: 3, attendeePerEventLimit: 3,
      features: { exhibition_management: false },
    },
  });
  await prisma.subscription.updateMany({ where: { organizerId }, data: { planId: tinyPlanId, status: "active", currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000) } });
  void organizerToken;

  const makeEvent = async (title: string) => {
    const event = await prisma.event.create({
      data: {
        organizerId, ownerId: userId, title, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
        startDate: new Date(Date.now() + 7 * 86_400_000), endDate: new Date(Date.now() + 8 * 86_400_000),
        moduleEnablements: { create: { moduleType: "TICKETING", enabled: true } },
      },
    });
    eventIds.push(event.id);
    const ticket = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "Free pass", price: 0, capacity: 100, currency: "INR", maxPerOrder: 5, status: "ACTIVE" } });
    return { eventId: event.id, ticketId: ticket.id };
  };
  const first = await makeEvent(`Cap conference ${ts}`);

  const visitors: string[] = [];
  for (let i = 0; i < 3; i++) {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `pricing-v2-visitor-${i}-${ts}` },
      body: JSON.stringify({ email: `pricing-v2-visitor-${i}-${ts}@example.com`, password: "TestPassword123!", fullName: `Cap Visitor ${i}`, userType: "visitor" }),
    });
    const body = await res.json();
    assert.equal(res.status, 201, JSON.stringify(body));
    extraUserIds.push(body.user.id);
    visitors.push(body.token);
  }
  const buy = (token: string, ticketId: string, quantity: number) =>
    call("POST", "/api/event-ticket-orders/checkout", token, { attendeeName: "Cap Buyer", attendeeEmail: `cap-buyer-${ts}@example.com`, lines: [{ eventTicketTypeId: ticketId, quantity }] }, { "Idempotency-Key": crypto.randomUUID() });

  const firstOrder = await buy(visitors[0], first.ticketId, 2);
  assert.equal(firstOrder.status, 201, JSON.stringify(await firstOrder.json()));

  // One place is left; two buyers race for it with one ticket each.
  const raced = await Promise.all([buy(visitors[1], first.ticketId, 1), buy(visitors[2], first.ticketId, 1)]);
  assert.deepEqual(raced.map((r) => r.status).sort(), [201, 409]);
  const refusedBody = await raced.find((r) => r.status === 409)!.json();
  assert.equal(refusedBody.error?.code ?? refusedBody.code, "PLAN_LIMIT_EXCEEDED", JSON.stringify(refusedBody));

  const held = await prisma.eventTicketReservation.aggregate({ where: { eventId: first.eventId, status: { in: ["ACTIVE", "CONVERTED"] } }, _sum: { quantity: true } });
  assert.equal(held._sum.quantity, 3, "never more than the cap");

  // The cap is per event: another event of the same organizer starts from zero.
  const second = await makeEvent(`Cap workshop ${ts}`);
  const other = await buy(visitors[1], second.ticketId, 3);
  assert.equal(other.status, 201, JSON.stringify(await other.json()));
});
