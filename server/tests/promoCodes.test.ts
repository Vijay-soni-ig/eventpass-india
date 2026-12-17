import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// Organizer promo codes: management API, quote, and checkout pricing.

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


const attendee = { attendeeName: "Promo Buyer", attendeeEmail: `promo-buyer-${ts}@example.com` };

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
  const organizer = await signup(`promo-organizer-${ts}@example.com`, "organizer");
  organizerToken = organizer.token;
  strangerToken = (await signup(`promo-stranger-${ts}@example.com`, "organizer")).token;
  const { organizerId } = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.id, role: "owner" }, select: { organizerId: true } });
  visitorAToken = (await signup(`promo-visitor-a-${ts}@example.com`, "visitor")).token;
  visitorBToken = (await signup(`promo-visitor-b-${ts}@example.com`, "visitor")).token;
  visitorCToken = (await signup(`promo-visitor-c-${ts}@example.com`, "visitor")).token;
  eventId = await createEvent(organizerId, organizer.id, "Promo Summit");
  ticketId = (await prisma.eventTicketType.create({ data: { eventId, name: "Adult", price: 500, capacity: 50, currency: "INR", maxPerOrder: 5, status: "ACTIVE" } })).id;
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
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("an organizer creates and lists codes; duplicates, bad values and other organizers are refused", async () => {
  const created = await newCode(" spring 20 ");
  assert.equal(created.code, "SPRING20", "codes are stored upper-case without spaces");
  const duplicate = await api(organizerToken, "/api/organizer/event-promo-codes", "POST", { eventId, code: "spring20", discountType: "FIXED", discountValue: 50 });
  assert.equal(duplicate.status, 409);
  const tooBig = await api(organizerToken, "/api/organizer/event-promo-codes", "POST", { eventId, code: "BIGONE", discountType: "PERCENT", discountValue: 150 });
  assert.equal(tooBig.status, 400);
  const badWindow = await api(organizerToken, "/api/organizer/event-promo-codes", "POST", { eventId, code: "BADWIN", discountType: "FIXED", discountValue: 10, startsAt: "2030-01-02T00:00:00.000Z", expiresAt: "2030-01-01T00:00:00.000Z" });
  assert.equal(badWindow.status, 400);

  const list = await api(organizerToken, `/api/organizer/event-promo-codes?eventId=${eventId}`, "GET");
  assert.equal(list.status, 200);
  assert.ok((await list.json()).promoCodes.some((p: { code: string; redemptions: number }) => p.code === "SPRING20" && p.redemptions === 0));

  // Another organizer cannot see, create or change them.
  assert.equal((await api(strangerToken, `/api/organizer/event-promo-codes?eventId=${eventId}`, "GET")).status, 404);
  assert.equal((await api(strangerToken, "/api/organizer/event-promo-codes", "POST", { eventId, code: "STRANGER", discountType: "FIXED", discountValue: 10 })).status, 404);
  assert.equal((await api(strangerToken, `/api/organizer/event-promo-codes/${created.id}`, "PATCH", { active: false })).status, 404);
  // A visitor is refused outright.
  assert.equal((await api(visitorAToken, `/api/organizer/event-promo-codes?eventId=${eventId}`, "GET")).status >= 400, true);
});

test("checkout with a percent code prices the order on the server and records the discount", async () => {
  await newCode("TWENTY");
  const quote = await api(visitorAToken, "/api/event-ticket-orders/checkout/quote", "POST", { lines: lines(), promoCode: "twenty" });
  const quoted = await quote.json();
  assert.equal(quote.status, 200, JSON.stringify(quoted));
  assert.equal(quoted.subtotal, 1000);
  assert.equal(quoted.discountAmount, 200);
  assert.equal(quoted.totalAmount, 800);

  const response = await checkout(visitorAToken, { ...attendee, lines: lines(), promoCode: "twenty" });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(Number(body.order.subtotal), 1000);
  assert.equal(Number(body.order.discountAmount), 200);
  assert.equal(Number(body.order.totalAmount), 800);
  assert.equal(body.checkout.amount, 800, "the gateway is asked for the discounted amount");
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: body.payment.id } });
  assert.equal(Number(payment.amount), 800);
  assert.equal(Number(payment.discountAmount), 200);
  assert.ok(body.order.promoCodeId);

  // One use per buyer.
  const again = await checkout(visitorAToken, { ...attendee, lines: lines(), promoCode: "TWENTY" });
  assert.equal(again.status, 409);
  assert.equal((await again.json()).error.code, "PROMO_ALREADY_USED");
});

test("a fixed code is capped at the subtotal and a 100% code makes a free paid order", async () => {
  await newCode("HUGEOFF", { discountType: "FIXED", discountValue: 5000 });
  const huge = await checkout(visitorBToken, { ...attendee, attendeeEmail: `b-${ts}@example.com`, lines: lines(), promoCode: "hugeoff" });
  const hugeBody = await huge.json();
  assert.equal(huge.status, 201, JSON.stringify(hugeBody));
  assert.equal(Number(hugeBody.order.discountAmount), 1000, "never more than the price");
  assert.equal(hugeBody.checkout, null, "nothing to pay");
  assert.equal(hugeBody.order.status, "PAID");
  const tickets = await prisma.eventTicket.count({ where: { eventTicketOrderId: hugeBody.order.id } });
  assert.equal(tickets, 2, "tickets are issued for a fully discounted order");
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: hugeBody.order.paymentId } });
  assert.equal(payment.provider, "free", "a fully discounted order never reaches a gateway");
  assert.equal(payment.paymentAccountId, null);
});

test("unknown, inactive, expired and not-yet-active codes are refused with a reason", async () => {
  const cases: Array<[string, string, Record<string, unknown>?, "deactivate"?]> = [
    ["NOPE", "PROMO_NOT_FOUND"],
    ["OFFNOW", "PROMO_INACTIVE", {}, "deactivate"],
    ["LONGGONE", "PROMO_EXPIRED", { startsAt: "2020-01-01T00:00:00.000Z", expiresAt: "2020-02-01T00:00:00.000Z" }],
    ["NOTYET", "PROMO_NOT_STARTED", { startsAt: "2099-01-01T00:00:00.000Z" }],
  ];
  for (const [code, expected, extra, mode] of cases) {
    if (code !== "NOPE") {
      const promo = await newCode(code, extra ?? {});
      if (mode === "deactivate") assert.equal((await api(organizerToken, `/api/organizer/event-promo-codes/${promo.id}`, "PATCH", { active: false })).status, 200);
    }
    const res = await checkout(visitorCToken, { ...attendee, attendeeEmail: `c-${ts}@example.com`, lines: lines(), promoCode: code });
    assert.equal(res.status, 409, `${code}: ${await res.clone().text()}`);
    assert.equal((await res.json()).error.code, expected, code);
  }
  assert.equal(await prisma.eventTicketOrder.count({ where: { eventId, userId: (await prisma.user.findFirstOrThrow({ where: { email: `promo-visitor-c-${ts}@example.com` } })).id } }), 0, "a refused code creates no order");
});

test("the last redemption goes to one buyer when two check out at once", async () => {
  await newCode("LASTONE", { maxRedemptions: 1 });
  const [first, second] = await Promise.all([
    checkout(visitorBToken, { ...attendee, attendeeEmail: `race-b-${ts}@example.com`, lines: [{ eventTicketTypeId: ticketId, quantity: 1 }], promoCode: "LASTONE" }),
    checkout(visitorCToken, { ...attendee, attendeeEmail: `race-c-${ts}@example.com`, lines: [{ eventTicketTypeId: ticketId, quantity: 1 }], promoCode: "LASTONE" }),
  ]);
  const statuses = [first.status, second.status].sort();
  assert.deepEqual(statuses, [201, 409], `got ${statuses}`);
  const loser = first.status === 409 ? first : second;
  assert.equal((await loser.json()).error.code, "PROMO_EXHAUSTED");
});

test("repeating a checkout with the same key and code replays; a different code under that key conflicts", async () => {
  await newCode("REPLAYME");
  await newCode("OTHERONE");
  const key = crypto.randomUUID();
  const buyer = { ...attendee, attendeeEmail: `replay-${ts}@example.com` };
  const token = (await signup(`promo-replay-${ts}@example.com`, "visitor")).token;
  const first = await checkout(token, { ...buyer, lines: lines(), promoCode: "REPLAYME" }, key);
  assert.equal(first.status, 201, await first.clone().text());
  const replay = await checkout(token, { ...buyer, lines: lines(), promoCode: "replayme" }, key);
  assert.equal(replay.status, 200);
  const conflict = await checkout(token, { ...buyer, lines: lines(), promoCode: "OTHERONE" }, key);
  assert.equal(conflict.status, 409);
});

test("a code's limit can be changed (not to zero) and its discount cannot be edited", async () => {
  const promo = await newCode("LIMITED", { maxRedemptions: 5 });
  const token = (await signup(`promo-limited-${ts}@example.com`, "visitor")).token;
  assert.equal((await checkout(token, { ...attendee, attendeeEmail: `lim-${ts}@example.com`, lines: lines(), promoCode: "LIMITED" })).status, 201);
  assert.equal((await api(organizerToken, `/api/organizer/event-promo-codes/${promo.id}`, "PATCH", { maxRedemptions: 1 })).status, 200, "one use so far, a limit of one is fine");
  assert.equal((await api(organizerToken, `/api/organizer/event-promo-codes/${promo.id}`, "PATCH", { maxRedemptions: 0 })).status, 400);
  const list = await (await api(organizerToken, `/api/organizer/event-promo-codes?eventId=${eventId}`, "GET")).json();
  assert.equal(list.promoCodes.find((p: { code: string }) => p.code === "LIMITED").redemptions, 1);
  const patchDiscount = await api(organizerToken, `/api/organizer/event-promo-codes/${promo.id}`, "PATCH", { discountValue: 90 });
  assert.equal(patchDiscount.status, 400, "the discount itself cannot be changed");
});

test("with ticketing switched off the promo code API refuses to list, create or change codes", async () => {
  const promo = await newCode("MODULEOFF");
  await prisma.eventModuleEnablement.updateMany({ where: { eventId, moduleType: "TICKETING" }, data: { enabled: false } });
  try {
    assert.equal((await api(organizerToken, `/api/organizer/event-promo-codes?eventId=${eventId}`, "GET")).status, 409);
    assert.equal((await api(organizerToken, "/api/organizer/event-promo-codes", "POST", { eventId, code: "NEWONE", discountType: "FIXED", discountValue: 10 })).status, 409);
    assert.equal((await api(organizerToken, `/api/organizer/event-promo-codes/${promo.id}`, "PATCH", { active: false })).status, 409);
  } finally {
    await prisma.eventModuleEnablement.updateMany({ where: { eventId, moduleType: "TICKETING" }, data: { enabled: true } });
  }
});
