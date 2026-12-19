import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { gatewayRefusal, organizerCanTakePaidOrders, PaymentAccountError, resolveCheckoutAccount } from "../src/lib/paymentAccounts";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * Paid tickets need a way to be paid. When the organizer has no connected
 * payment account (and no direct UPI) and the platform may not collect for
 * them (production), the public ticket list says paid tickets aren't on sale,
 * a paid hold is refused up front, and the organizer's payment settings say
 * paid orders can't be taken. Free tickets keep working. Outside production
 * the platform account collects, so nothing changes there.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.organizerPaymentAccount.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.organizerDirectPaymentSettings.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("paidTicketsNeedPaymentAccount cleanup failed", error);
  } finally {
    await stop();
  }
});

/** Runs fn as production with platform collection not allowed, then restores the environment. */
async function asProduction<T>(fn: () => Promise<T>, extra: Record<string, string> = {}): Promise<T> {
  const keys = ["NODE_ENV", "ALLOW_PLATFORM_COLLECTION", "ALLOW_TEST_MODE_PAYMENTS", ...Object.keys(extra)];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.NODE_ENV = "production";
  delete process.env.ALLOW_PLATFORM_COLLECTION;
  delete process.env.ALLOW_TEST_MODE_PAYMENTS;
  Object.assign(process.env, extra);
  try {
    return await fn();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function signup(label: string) {
  const email = `paidsale-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `paidsale:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Paid ${label}`, userType: "visitor" }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.ok(body.token, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token, email };
}

async function newOrganizer(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `paidsale-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  return organizer;
}

/** A published conference with one paid and one free ticket type. */
async function conference(token: string) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Paid sale conference ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const body = await res.json() as { event: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  eventIds.push(body.event.id);
  await prisma.event.update({ where: { id: body.event.id }, data: { status: "PUBLISHED" } });
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: body.event.id, moduleType: "TICKETING" } },
    create: { eventId: body.event.id, moduleType: "TICKETING", enabled: true },
    update: { enabled: true },
  });
  const paid = await prisma.eventTicketType.create({ data: { eventId: body.event.id, name: "Delegate", capacity: 100, maxPerOrder: 5, price: 500, status: "ACTIVE" } });
  const free = await prisma.eventTicketType.create({ data: { eventId: body.event.id, name: "Student", capacity: 100, maxPerOrder: 5, price: 0, status: "ACTIVE" } });
  return { eventId: body.event.id, paidTypeId: paid.id, freeTypeId: free.id };
}

async function hold(token: string, email: string, eventTicketTypeId: string) {
  const res = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventTicketTypeId, attendeeName: "Paid Visitor", attendeeEmail: email, quantity: 1 }),
  });
  return { status: res.status, body: await res.json() as { error?: string; code?: string; reservation?: { id: string } } };
}

async function publicTickets(eventId: string) {
  const res = await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`);
  assert.equal(res.status, 200);
  return await res.json() as { paidTicketsOnSale: boolean; paymentOptions: { gateway: boolean; direct: boolean } };
}

async function canTakeFromSettings(token: string, organizerId: string) {
  const res = await fetch(`${baseUrl}/api/organizer/payment-account`, { headers: auth(token) });
  const body = await res.json() as { organizers: Array<{ organizer: { id: string }; canTakePaidOrders: boolean }> };
  assert.equal(res.status, 200, JSON.stringify(body));
  return body.organizers.find((row) => row.organizer.id === organizerId)?.canTakePaidOrders;
}

test("one rule decides whether the gateway can take a paid order", async () => {
  const live = { status: "connected", mode: "live" } as const;
  const testMode = { status: "connected", mode: "test" } as const;
  const disconnected = { status: "disconnected", mode: "live" } as const;
  // Outside production the platform collects when nothing is connected.
  assert.equal(gatewayRefusal(null), null);
  assert.equal(gatewayRefusal(testMode), null);
  await asProduction(async () => {
    assert.equal(gatewayRefusal(null)?.code, "PAYMENT_ACCOUNT_NOT_CONNECTED");
    assert.equal(gatewayRefusal(disconnected)?.code, "PAYMENT_ACCOUNT_NOT_CONNECTED");
    assert.equal(gatewayRefusal(testMode)?.code, "PAYMENT_ACCOUNT_TEST_MODE_IN_PRODUCTION");
    assert.equal(gatewayRefusal(live), null);
  });
  await asProduction(async () => {
    assert.equal(gatewayRefusal(null), null);
  }, { ALLOW_PLATFORM_COLLECTION: "true" });
});

test("organizerCanTakePaidOrders agrees with checkout, and direct UPI counts as a way to be paid", async () => {
  const organizer = await newOrganizer("helper");
  assert.equal(await organizerCanTakePaidOrders(organizer.organizerId), true);
  await asProduction(async () => {
    assert.equal(await organizerCanTakePaidOrders(organizer.organizerId), false);
    await assert.rejects(resolveCheckoutAccount(organizer.organizerId), (error: unknown) => error instanceof PaymentAccountError && error.code === "PAYMENT_ACCOUNT_NOT_CONNECTED");
  });
  await prisma.organizerDirectPaymentSettings.create({ data: { organizerId: organizer.organizerId, enabled: true, upiId: "paidsale@okhdfcbank", payeeName: "Paid Sale" } });
  await asProduction(async () => {
    assert.equal(await organizerCanTakePaidOrders(organizer.organizerId), true);
  });
});

test("without a payment account in production, paid tickets aren't on sale and a paid hold is refused; free tickets still work", async () => {
  const organizer = await newOrganizer("public");
  const event = await conference(organizer.token);
  const visitor = await signup("buyer");

  await asProduction(async () => {
    const tickets = await publicTickets(event.eventId);
    assert.equal(tickets.paidTicketsOnSale, false);
    assert.deepEqual(tickets.paymentOptions, { gateway: false, direct: false });

    const paid = await hold(visitor.token, visitor.email, event.paidTypeId);
    assert.equal(paid.status, 409, JSON.stringify(paid.body));
    assert.equal(paid.body.code, "PAYMENT_ACCOUNT_NOT_CONNECTED");
    assert.match(paid.body.error ?? "", /aren't on sale yet/);
    assert.equal(await prisma.eventTicketReservation.count({ where: { eventTicketTypeId: event.paidTypeId } }), 0, "nothing is held for a paid ticket nobody can pay for");

    const free = await hold(visitor.token, visitor.email, event.freeTypeId);
    assert.equal(free.status, 201, JSON.stringify(free.body));

    assert.equal(await canTakeFromSettings(organizer.token, organizer.organizerId), false);
  });

  // Outside production the platform account collects, exactly as before.
  const tickets = await publicTickets(event.eventId);
  assert.equal(tickets.paidTicketsOnSale, true);
  const paid = await hold(visitor.token, visitor.email, event.paidTypeId);
  assert.equal(paid.status, 201, JSON.stringify(paid.body));
  assert.equal(await canTakeFromSettings(organizer.token, organizer.organizerId), true);
});

test("a connected live account puts paid tickets on sale in production; a test-mode one does not", async () => {
  const organizer = await newOrganizer("connected");
  const event = await conference(organizer.token);
  const visitor = await signup("connected-buyer");
  const account = await prisma.organizerPaymentAccount.create({
    data: { organizerId: organizer.organizerId, keyId: "rzp_test_PaidSale1234", keySecretEncrypted: "v1:x:y:z", webhookSecretEncrypted: "v1:x:y:z", mode: "test" },
  });

  await asProduction(async () => {
    assert.equal((await publicTickets(event.eventId)).paidTicketsOnSale, false);
    const refused = await hold(visitor.token, visitor.email, event.paidTypeId);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.code, "PAYMENT_ACCOUNT_TEST_MODE_IN_PRODUCTION");
    assert.equal(await canTakeFromSettings(organizer.token, organizer.organizerId), false);

    await prisma.organizerPaymentAccount.update({ where: { id: account.id }, data: { mode: "live", keyId: "rzp_live_PaidSale1234" } });
    assert.equal((await publicTickets(event.eventId)).paidTicketsOnSale, true);
    const held = await hold(visitor.token, visitor.email, event.paidTypeId);
    assert.equal(held.status, 201, JSON.stringify(held.body));
    assert.equal(await canTakeFromSettings(organizer.token, organizer.organizerId), true);
  });
});
