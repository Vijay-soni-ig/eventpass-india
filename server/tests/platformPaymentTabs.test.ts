import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";

// An organizer's and an exhibition's Payments tabs listed older ticket bookings and stalls only: Event checkout
// payments (how visitors buy now) and the organizer's plan purchases were missing.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const cleanup: { orders: string[]; reservations: string[]; purchases: string[]; payments: string[] } = { orders: [], reservations: [], purchases: [], payments: [] };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.eventTicketReservation.deleteMany({ where: { id: { in: cleanup.reservations } } });
  await prisma.eventTicketOrder.deleteMany({ where: { id: { in: cleanup.orders } } });
  await prisma.planPurchase.deleteMany({ where: { id: { in: cleanup.purchases } } });
  await prisma.payment.deleteMany({ where: { id: { in: cleanup.payments } } });
  await cleanupOrganizers(organizerIds);
  await cleanupOrphanFreePayments();
  await stop();
  await prisma.$disconnect();
});

test("organizer and exhibition payment tabs include Event checkout payments and plan purchases", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "platform-payment-tabs", ts);
  organizerIds.push(owner.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true, name: true } });
  const eventId = exhibition.eventId!;
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId } });
  const eventType = await prisma.eventTicketType.findUniqueOrThrow({ where: { legacyTicketTypeId: legacyType.id } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });

  const ticketPayment = await prisma.payment.create({
    data: { amount: 300, baseAmount: 300, organizerAmount: 300, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id },
  });
  cleanup.payments.push(ticketPayment.id);
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: eventType.id, userId: owner.userId, attendeeName: "Tab Buyer", attendeeEmail: `tab-${ts}@example.com`, quantity: 1, unitPrice: 300, currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000) },
  });
  cleanup.reservations.push(reservation.id);
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, reservations: { connect: { id: reservation.id } }, userId: owner.userId, paymentId: ticketPayment.id, quantity: 1, unitPrice: 300, subtotal: 300, totalAmount: 300, currency: "INR", status: "PAID" },
  });
  cleanup.orders.push(order.id);

  const planPayment = await prisma.payment.create({
    data: { amount: 999, baseAmount: 999, organizerAmount: 999, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id },
  });
  cleanup.payments.push(planPayment.id);
  const plan = await prisma.plan.findUniqueOrThrow({ where: { id: "plan-growth" } });
  const purchase = await prisma.planPurchase.create({
    data: { organizerId: owner.organizerId, planId: plan.id, purchasedByUserId: owner.userId, listPrice: 999, amount: 999, status: "paid", paymentId: planPayment.id },
  });
  cleanup.purchases.push(purchase.id);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  }).then((r) => r.json());
  const get = async (path: string) => {
    const res = await fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${login.token}` } });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body.payments as Array<{ id: string; kind: string; forName?: string; payer?: string }>;
  };

  const organizerPayments = await get(`/api/platform/organizers/${owner.organizerId}/payments`);
  const ticketRow = organizerPayments.find((p) => p.id === ticketPayment.id);
  assert.ok(ticketRow, "the Event checkout payment is listed for the organizer");
  assert.equal(ticketRow.kind, "ticket");
  assert.equal(ticketRow.forName, exhibition.name);
  const planRow = organizerPayments.find((p) => p.id === planPayment.id);
  assert.ok(planRow, "the plan purchase is listed for the organizer");
  assert.equal(planRow.kind, "plan");

  const exhibitionPayments = await get(`/api/platform/exhibitions/${owner.firstExhibitionId}/payments`);
  const row = exhibitionPayments.find((p) => p.id === ticketPayment.id);
  assert.ok(row, "the Event checkout payment is listed for the exhibition");
  assert.equal(row.kind, "ticket");
  const user = await prisma.user.findUniqueOrThrow({ where: { id: owner.userId } });
  assert.equal(row.payer, user.fullName ?? user.email);
  assert.ok(!exhibitionPayments.some((p) => p.id === planPayment.id), "plan purchases are not an exhibition's payments");
});
