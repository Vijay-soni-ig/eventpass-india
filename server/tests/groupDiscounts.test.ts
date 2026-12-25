import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bestGroupTier, computeGroupDiscount, invoiceDiscountLabel } from "../src/lib/groupDiscounts";

// Automatic group discounts: management API, public tiers, quote, checkout, the no-stacking rule and the invoice label.

let baseUrl: string;
let stop: () => Promise<void>;

const ts = Date.now();
const password = "TestPassword123!";
const eventIds: string[] = [];
const userIds: string[] = [];
let eventId: string;
let ticketId: string;
let visitorAToken: string;
let visitorBToken: string;
let visitorCToken: string;
let organizerToken: string;
let strangerToken: string;

async function signup(email: string, userType: "visitor" | "organizer") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, fullName: "Checkout " + userType, userType }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, token: body.token as string };
}

async function createEvent(organizerId: string, ownerId: string, title: string) {
  const event = await prisma.event.create({
    data: {
      organizerId,
      ownerId,
      title,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date(Date.now() + 7 * 86_400_000),
      endDate: new Date(Date.now() + 8 * 86_400_000),
      moduleEnablements: { create: { moduleType: "TICKETING", enabled: true } },
    },
  });
  eventIds.push(event.id);
  return event.id;
}

function checkout(token: string, body: unknown, idempotencyKey: string = crypto.randomUUID()) {
  return fetch(`${baseUrl}/api/event-ticket-orders/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}


const attendee = { attendeeName: "Promo Buyer", attendeeEmail: `group-buyer-${ts}@example.com` };

function api(token: string, path: string, method: string, body?: unknown) {
  return fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
}
const line = [{ eventTicketTypeId: "", quantity: 2 }];
const lines = () => [{ ...line[0], eventTicketTypeId: ticketId }];
async function newCode(code: string, extra: Record<string, unknown> = {}) {
  const res = await api(organizerToken, "/api/organizer/event-promo-codes", "POST", { eventId, code, discountType: "PERCENT", discountValue: 20, ...extra });
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()).promoCode as { id: string; code: string };
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await signup(`group-organizer-${ts}@example.com`, "organizer");
  organizerToken = organizer.token;
  strangerToken = (await signup(`group-stranger-${ts}@example.com`, "organizer")).token;
  const { organizerId } = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.id, role: "owner" }, select: { organizerId: true } });
  visitorAToken = (await signup(`group-visitor-a-${ts}@example.com`, "visitor")).token;
  visitorBToken = (await signup(`group-visitor-b-${ts}@example.com`, "visitor")).token;
  visitorCToken = (await signup(`group-visitor-c-${ts}@example.com`, "visitor")).token;
  eventId = await createEvent(organizerId, organizer.id, "Group Summit");
  ticketId = (await prisma.eventTicketType.create({ data: { eventId, name: "Adult", price: 500, capacity: 50, currency: "INR", maxPerOrder: 20, status: "ACTIVE" } })).id;
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: orders.map((order) => order.paymentId) } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((order) => order.paymentId) } } });
    await prisma.eventPromoCode.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventGroupDiscount.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const TIERS_PATH = "/api/organizer/event-promo-codes/group-discounts";
const qty = (quantity: number) => [{ eventTicketTypeId: ticketId, quantity }];

test("the rules: best tier reached, never more than the subtotal, plain invoice label", () => {
  const tiers = [{ minQuantity: 5, percentOff: 10 }, { minQuantity: 10, percentOff: 15 }];
  assert.equal(bestGroupTier(tiers, 4), null);
  assert.deepEqual(bestGroupTier(tiers, 9), tiers[0]);
  assert.deepEqual(bestGroupTier(tiers, 10), tiers[1]);
  assert.equal(computeGroupDiscount({ minQuantity: 2, percentOff: 33.33 }, 100), 33.33);
  assert.equal(invoiceDiscountLabel({ promoCode: null, groupDiscountMinQuantity: 5, groupDiscountPercent: 10 }), "Group discount (10% off 5+ tickets)");
  assert.equal(invoiceDiscountLabel({ promoCode: { code: "EARLY" }, groupDiscountMinQuantity: null, groupDiscountPercent: null }), "Promo code EARLY");
  assert.equal(invoiceDiscountLabel({ promoCode: null, groupDiscountMinQuantity: null, groupDiscountPercent: null }), null);
});

test("an organizer saves tiers; bad lists and other organizers are refused; buyers see them on the public ticket list", async () => {
  const bad = [
    { tiers: [{ minQuantity: 1, percentOff: 10 }] },
    { tiers: [{ minQuantity: 5, percentOff: 95 }] },
    { tiers: [{ minQuantity: 5, percentOff: 10 }, { minQuantity: 5, percentOff: 20 }] },
    { tiers: [{ minQuantity: 5, percentOff: 20 }, { minQuantity: 10, percentOff: 10 }] },
    { tiers: Array.from({ length: 6 }, (_, i) => ({ minQuantity: i + 2, percentOff: i + 1 })) },
  ];
  for (const body of bad) {
    const res = await api(organizerToken, TIERS_PATH, "PUT", { eventId, ...body });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal((await api(strangerToken, TIERS_PATH, "PUT", { eventId, tiers: [] })).status, 404);
  assert.equal((await api(strangerToken, `${TIERS_PATH}?eventId=${eventId}`, "GET")).status, 404);
  assert.equal((await api(visitorAToken, TIERS_PATH, "PUT", { eventId, tiers: [] })).status, 403);

  const saved = await api(organizerToken, TIERS_PATH, "PUT", { eventId, tiers: [{ minQuantity: 10, percentOff: 15 }, { minQuantity: 5, percentOff: 10 }] });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.deepEqual((await saved.json()).tiers, [{ minQuantity: 5, percentOff: 10 }, { minQuantity: 10, percentOff: 15 }]);
  const read = await api(organizerToken, `${TIERS_PATH}?eventId=${eventId}`, "GET");
  assert.deepEqual((await read.json()).tiers, [{ minQuantity: 5, percentOff: 10 }, { minQuantity: 10, percentOff: 15 }]);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "eventGroupDiscount.updated", entityId: eventId } }));

  const publicList = await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`);
  assert.deepEqual((await publicList.json()).groupDiscounts, [{ minQuantity: 5, percentOff: 10 }, { minQuantity: 10, percentOff: 15 }]);
});

test("the quote and checkout apply the best tier automatically and store it on the order", async () => {
  const small = await api(visitorAToken, "/api/event-ticket-orders/checkout/quote", "POST", { lines: qty(4) });
  const smallBody = await small.json();
  assert.equal(smallBody.discountAmount, 0);
  assert.equal(smallBody.groupDiscount, null);

  const quote = await api(visitorAToken, "/api/event-ticket-orders/checkout/quote", "POST", { lines: qty(6) });
  const quoted = await quote.json();
  assert.equal(quote.status, 200, JSON.stringify(quoted));
  assert.equal(quoted.subtotal, 3000);
  assert.equal(quoted.discountAmount, 300);
  assert.equal(quoted.totalAmount, 2700);
  assert.deepEqual(quoted.groupDiscount, { minQuantity: 5, percentOff: 10 });

  // The display quote the page uses before sign-in gives the same total.
  const display = await fetch(`${baseUrl}/api/pricing/quote?baseAmount=3000&eventId=${eventId}&kind=ticket&discountAmount=300`);
  assert.equal((await display.json()).breakdown.totalAmount, 2700);

  const response = await checkout(visitorAToken, { ...attendee, lines: qty(10) });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(Number(body.order.discountAmount), 750);
  assert.equal(Number(body.order.totalAmount), 4250);
  const order = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: body.order.id } });
  assert.equal(order.groupDiscountMinQuantity, 10);
  assert.equal(Number(order.groupDiscountPercent), 15);
  assert.equal(order.promoCodeId, null);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: order.paymentId } });
  assert.equal(Number(payment.discountAmount), 750);
});

test("a promo code and a group discount never combine: the larger one wins, and a skipped code is not used up", async () => {
  await newCode("SMALL5", { discountValue: 5 });
  await newCode("BIG50", { discountValue: 50 });

  // 6 tickets: the group's 10% beats the code's 5%. The quote says the code was skipped.
  const skipped = await api(visitorBToken, "/api/event-ticket-orders/checkout/quote", "POST", { lines: qty(6), promoCode: "small5" });
  const skippedBody = await skipped.json();
  assert.equal(skippedBody.discountAmount, 300);
  assert.equal(skippedBody.promoCode, null);
  assert.equal(skippedBody.promoSkipped, true);

  const key = crypto.randomUUID();
  const buyer = { ...attendee, attendeeEmail: `skip-${ts}@example.com` };
  const first = await checkout(visitorBToken, { ...buyer, lines: qty(6), promoCode: "SMALL5" }, key);
  const firstBody = await first.json();
  assert.equal(first.status, 201, JSON.stringify(firstBody));
  assert.equal(Number(firstBody.order.discountAmount), 300);
  const stored = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: firstBody.order.id } });
  assert.equal(stored.promoCodeId, null, "the skipped code does not count as redeemed");
  // A retry of the same request returns the same order instead of a mismatch.
  const replay = await checkout(visitorBToken, { ...buyer, lines: qty(6), promoCode: "SMALL5" }, key);
  assert.ok([200, 201].includes(replay.status), await replay.clone().text());
  assert.equal((await replay.json()).order.id, firstBody.order.id);

  // 6 tickets with a 50% code: the code wins and is recorded; no group tier on the order.
  const won = await checkout(visitorCToken, { ...attendee, attendeeEmail: `big-${ts}@example.com`, lines: qty(6), promoCode: "big50" });
  const wonBody = await won.json();
  assert.equal(won.status, 201, JSON.stringify(wonBody));
  assert.equal(Number(wonBody.order.discountAmount), 1500);
  const wonOrder = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: wonBody.order.id }, include: { promoCode: true } });
  assert.equal(wonOrder.promoCode?.code, "BIG50");
  assert.equal(wonOrder.groupDiscountMinQuantity, null);

  // A bad code is still reported even when a group discount would apply.
  const badCode = await api(visitorCToken, "/api/event-ticket-orders/checkout/quote", "POST", { lines: qty(6), promoCode: "NOPE" });
  assert.equal(badCode.status, 409);
});

test("removing every tier turns group discounts off", async () => {
  const cleared = await api(organizerToken, TIERS_PATH, "PUT", { eventId, tiers: [] });
  assert.equal(cleared.status, 200);
  const quote = await api(visitorAToken, "/api/event-ticket-orders/checkout/quote", "POST", { lines: qty(12) });
  assert.equal((await quote.json()).discountAmount, 0);
});
