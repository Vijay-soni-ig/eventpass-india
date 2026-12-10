import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
let eventId: string | null = null;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    if (eventId) {
      const orders = await prisma.eventTicketOrder.findMany({ where: { eventId }, select: { paymentId: true } });
      const paymentIds = orders.map((o) => o.paymentId);
      await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await prisma.eventTicket.deleteMany({ where: { eventId } });
      await prisma.eventTicketOrder.deleteMany({ where: { eventId } });
      await prisma.eventTicketReservation.deleteMany({ where: { eventId } });
      await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    }
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await cleanupOrganizers(organizerIds);
  } catch (error) {
    console.error("exhibition analytics refund cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const json = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });

test("a ticket refunded on its own keeps the rest of the order in exhibition analytics, net of the refund", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "analytics-single-refund", ts);
  organizerIds.push(owner.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true } });
  eventId = exhibition.eventId!;
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId } });
  const mirror = await prisma.eventTicketType.update({ where: { legacyTicketTypeId: legacyType.id }, data: { price: 500, capacity: 10, maxPerOrder: 5, status: "ACTIVE" } });
  const buyer = await prisma.user.create({ data: { email: `analytics-refund-${ts}@example.com`, passwordHash: "unused", fullName: "Analytics Buyer", userType: "visitor" } });
  userIds.push(buyer.id);

  // A paid two-ticket order through the exhibition's linked event.
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 1000, baseAmount: 1000, organizerAmount: 1000, currency: "INR", provider: "mock", providerPaymentId: `pay_${randomUUID()}`, status: "paid", pricingVersionId: pricingVersion.id } });
  const order = await prisma.eventTicketOrder.create({ data: { eventId, userId: buyer.id, paymentId: payment.id, quantity: 2, subtotal: 1000, totalAmount: 1000, currency: "INR", status: "PAID" } });
  await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: mirror.id, userId: buyer.id, orderId: order.id, attendeeName: "Analytics Buyer", attendeeEmail: buyer.email, quantity: 2, unitPrice: 500, currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000) },
  });
  const tickets = await Promise.all([0, 1].map((i) => prisma.eventTicket.create({
    data: { eventId: eventId!, eventTicketOrderId: order.id, eventTicketTypeId: mirror.id, userId: buyer.id, attendeeName: `Guest ${i}`, attendeeEmail: buyer.email, ticketCode: `ETX-AN-${i}-${ts}`, qrTokenHash: `an-hash-${i}-${ts}` },
  })));

  const analytics = async () => {
    const res = await fetch(`${baseUrl}/api/organizer/analytics/exhibitions/${owner.firstExhibitionId}`, { headers: json(owner.token) });
    assert.equal(res.status, 200, await res.clone().text());
    const body = await res.json() as { ticketSales: Array<{ ticketTypeId: string; sold: number; revenue: number | null }>; revenue: { ticket: number } | null };
    return { row: body.ticketSales.find((t) => t.ticketTypeId === legacyType.id), ticketRevenue: body.revenue?.ticket };
  };
  const before = await analytics();
  assert.equal(before.row?.sold, 2);
  assert.equal(before.row?.revenue, 1000);

  // One ticket goes back on its own.
  const started = await fetch(`${baseUrl}/api/organizer/payments/${payment.id}/refund`, { method: "POST", headers: json(owner.token), body: JSON.stringify({ eventTicketId: tickets[0].id, reason: "CUSTOMER_REQUEST", idempotencyKey: `an-${ts}` }) });
  const startedBody = await started.json();
  assert.equal(started.status, 201, JSON.stringify(startedBody));
  const done = await fetch(`${baseUrl}/api/organizer/payments/${payment.id}/refunds/${startedBody.refund.id}/mock-complete`, { method: "POST", headers: json(owner.token), body: JSON.stringify({ outcome: "success" }) });
  assert.equal(done.status, 200, await done.clone().text());
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, "partially_refunded");

  const afterRefund = await analytics();
  assert.equal(afterRefund.row?.sold, 1, "the other ticket is still sold");
  assert.equal(afterRefund.row?.revenue, 500, "revenue is what was paid less the refund");
  assert.equal(afterRefund.ticketRevenue, before.ticketRevenue! - 500);
});
