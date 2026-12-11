import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";

// A visitor who bought only through the Event checkout (how visitors buy now) was not a visitor to the platform:
// missing from the list, "Visitor not found" on the detail page, and impossible to suspend.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const cleanup: { users: string[]; tickets: string[]; checkIns: string[]; orders: string[]; reservations: string[]; payments: string[] } = { users: [], tickets: [], checkIns: [], orders: [], reservations: [], payments: [] };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.eventTicketCheckIn.deleteMany({ where: { id: { in: cleanup.checkIns } } });
  await prisma.eventTicket.deleteMany({ where: { id: { in: cleanup.tickets } } });
  await prisma.eventTicketReservation.deleteMany({ where: { id: { in: cleanup.reservations } } });
  await prisma.eventTicketOrder.deleteMany({ where: { id: { in: cleanup.orders } } });
  await prisma.payment.deleteMany({ where: { id: { in: cleanup.payments } } });
  await cleanupOrganizers(organizerIds);
  await cleanupOrphanFreePayments();
  await prisma.user.deleteMany({ where: { id: { in: cleanup.users } } });
  await stop();
  await prisma.$disconnect();
});

async function login(email: string, password = "DevPassword123!") {
  const r = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) }).then((res) => res.json());
  assert.ok(r.token, `login must succeed for ${email}`);
  return r.token as string;
}

test("a checkout-only visitor is listed, has a detail page with their tickets, and can be suspended", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "platform-visitor-checkout", ts);
  organizerIds.push(owner.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true, name: true } });
  const eventId = exhibition.eventId!;
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId } });
  const eventType = await prisma.eventTicketType.findUniqueOrThrow({ where: { legacyTicketTypeId: legacyType.id } });

  const email = `checkout-only-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `pvc:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Checkout Only ${ts}`, userType: "visitor", acceptedTerms: true }),
  }).then((r) => r.json());
  const userId = signup.user.id as string;
  cleanup.users.push(userId);

  // 2 tickets for ₹600, ₹200 refunded; one ticket checked in.
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({
    data: { amount: 600, baseAmount: 600, organizerAmount: 600, refundedAmount: 200, currency: "INR", provider: "test", status: "partially_refunded", pricingVersionId: pricingVersion.id },
  });
  cleanup.payments.push(payment.id);
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: eventType.id, userId, attendeeName: "Checkout Only", attendeeEmail: email, quantity: 2, unitPrice: 300, currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000) },
  });
  cleanup.reservations.push(reservation.id);
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, reservations: { connect: { id: reservation.id } }, userId, paymentId: payment.id, quantity: 2, unitPrice: 300, subtotal: 600, totalAmount: 600, currency: "INR", status: "PAID" },
  });
  cleanup.orders.push(order.id);
  const tickets = [];
  for (const status of ["USED", "ACTIVE"] as const) {
    const ticket = await prisma.eventTicket.create({
      data: { eventId, eventTicketOrderId: order.id, eventTicketTypeId: eventType.id, userId, attendeeName: "Checkout Only", attendeeEmail: email, ticketCode: `PV${ts}${status}`.slice(0, 30), qrTokenHash: crypto.randomUUID(), status },
    });
    cleanup.tickets.push(ticket.id);
    tickets.push(ticket);
  }
  const checkIn = await prisma.eventTicketCheckIn.create({ data: { eventTicketId: tickets[0].id, eventId, scannedByUserId: owner.userId } });
  cleanup.checkIns.push(checkIn.id);

  const adminToken = await login("platform.admin@eventpass.test");
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  const list = await call("GET", `/api/platform/visitors?search=${encodeURIComponent(email)}`);
  assert.equal(list.status, 200);
  const row = list.body.visitors.find((v: { id: string }) => v.id === userId);
  assert.ok(row, "listed although they never made an older booking");
  assert.equal(row.ticketsCount, 2);
  assert.equal(row.exhibitionsCount, 1);
  assert.equal(row.checkInsCount, 1);
  assert.equal(row.totalSpent, 400, "₹600 paid − ₹200 refunded");

  const detail = await call("GET", `/api/platform/visitors/${userId}`);
  assert.equal(detail.status, 200, "no more 'Visitor not found'");
  assert.equal(detail.body.visitor.totalSpent, 400);

  const purchases = await call("GET", `/api/platform/visitors/${userId}/tickets`);
  assert.equal(purchases.body.purchases.length, 1);
  assert.equal(purchases.body.purchases[0].eventName, exhibition.name);
  assert.equal(purchases.body.purchases[0].quantity, 2);
  assert.equal(purchases.body.purchases[0].checkedIn, 1);

  const payments = await call("GET", `/api/platform/visitors/${userId}/payments`);
  assert.equal(payments.body.payments.length, 1);
  assert.equal(payments.body.payments[0].refundedAmount, 200);

  const checkIns = await call("GET", `/api/platform/visitors/${userId}/checkins`);
  assert.equal(checkIns.body.checkIns.length, 1);

  const suspend = await call("PATCH", `/api/platform/visitors/${userId}/suspend`, { suspended: true, reason: "test" });
  assert.equal(suspend.status, 200, JSON.stringify(suspend.body));
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).suspended, true);
});
