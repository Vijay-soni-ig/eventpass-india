import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { paymentId: true } });
    const paymentIds = orders.map((order) => order.paymentId);
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await cleanupOrganizers(organizerIds);
  } catch (error) {
    console.error("ticket invoice cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const json = (token: string) => ({ Authorization: "Bearer " + token, "Content-Type": "application/json" });

test("the buyer gets an invoice for a paid ticket order that matches what they paid; nobody else does", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "ticket-invoice", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "enterprise", "active");
  await prisma.organizer.update({ where: { id: owner.organizerId }, data: { gst: "27AAPFU0939F1ZV", address: "1 Event Street, Pune" } });
  const event = await prisma.event.create({
    data: {
      organizerId: owner.organizerId, ownerId: owner.userId, title: `Invoice conf ${ts}`, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
      startDate: new Date(), endDate: new Date(Date.now() + 86_400_000), venue: "Hall A", city: "Pune",
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }] },
    },
  });
  eventIds.push(event.id);
  const type = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "Delegate", price: 500, currency: "INR", capacity: 10, maxPerOrder: 5, status: "ACTIVE" } });
  const buyer = await signupUser(baseUrl, `ticket-invoice-buyer-${ts}@example.com`, "Invoice Buyer", "visitor");
  const stranger = await signupUser(baseUrl, `ticket-invoice-stranger-${ts}@example.com`, "Stranger", "visitor");
  userIds.push(buyer.userId, stranger.userId);

  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId: event.id, eventTicketTypeId: type.id, userId: buyer.userId, attendeeName: "Invoice Buyer", attendeeEmail: `ticket-invoice-buyer-${ts}@example.com`, quantity: 2, unitPrice: 500, currency: "INR", status: "ACTIVE", expiresAt: new Date(Date.now() + 600_000) },
  });
  const orderRes = await fetch(`${baseUrl}/api/event-ticket-orders`, { method: "POST", headers: json(buyer.token), body: JSON.stringify({ reservationId: reservation.id }) });
  const orderBody = await orderRes.json();
  assert.equal(orderRes.status, 201, JSON.stringify(orderBody));
  const orderId = orderBody.order.id as string;
  const paymentId = orderBody.payment.id as string;

  const beforePaying = await fetch(`${baseUrl}/api/event-ticket-orders/${orderId}/invoice`, { headers: json(buyer.token) });
  assert.equal(beforePaying.status, 409, "no invoice before the payment is confirmed");

  const paid = await fetch(`${baseUrl}/api/payments/${paymentId}/mock-complete`, { method: "POST", headers: json(buyer.token), body: JSON.stringify({ outcome: "success" }) });
  assert.equal(paid.status, 200, await paid.text());

  const res = await fetch(`${baseUrl}/api/event-ticket-orders/${orderId}/invoice`, { headers: json(buyer.token) });
  assert.equal(res.status, 200, await res.clone().text());
  const { invoice } = await res.json();
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.match(invoice.invoiceNumber, /^INV-\d{4}-[0-9A-F]{8}$/);
  assert.deepEqual(invoice.lines, [{ description: "Delegate ticket", quantity: 2, unitPrice: 500, amount: 1000 }]);
  assert.equal(invoice.subtotal, Number(payment.baseAmount));
  assert.equal(invoice.total, Number(payment.amount), "the total is what the buyer was charged");
  assert.equal(invoice.status, "paid");
  assert.equal(invoice.seller.gstin, "27AAPFU0939F1ZV");
  assert.equal(invoice.buyer.name, "Invoice Buyer");
  assert.equal(invoice.event.city, "Pune");
  assert.equal(await prisma.auditLog.count({ where: { entityId: paymentId, action: "eventTicketOrder.invoice_generated" } }), 1);

  const foreign = await fetch(`${baseUrl}/api/event-ticket-orders/${orderId}/invoice`, { headers: json(stranger.token) });
  assert.equal(foreign.status, 404, "another person cannot read the invoice");
  const anonymous = await fetch(`${baseUrl}/api/event-ticket-orders/${orderId}/invoice`);
  assert.equal(anonymous.status, 401);
});

test("invoice lines name each ticket type once and always add up to the subtotal charged", async () => {
  const { buildTicketInvoice } = await import("../src/lib/ticketInvoice");
  const invoice = buildTicketInvoice({
    paymentId: "11111111-2222-3333-4444-555555555555", paymentStatus: "partially_refunded", currency: "INR", paidAt: new Date("2026-12-01T10:00:00Z"),
    baseAmount: 1600, platformFeeAmount: 0, feePaidBy: "organizer", gatewayFeeAmount: 10, processingFeePaidBy: "buyer", taxAmount: 0, taxPercent: null,
    discountAmount: 100, amount: 1510, refundedAmount: 500,
    lines: [{ ticketTypeName: "Delegate", quantity: 2, unitPrice: 500 }, { ticketTypeName: "VIP Pass", quantity: 1, unitPrice: 550 }],
    event: { name: "Conf", venue: null, city: null, startDate: null, endDate: null },
    seller: { name: "Org", address: null, gstin: null, pan: null },
    buyer: { name: "Buyer", address: null, gstin: null, pan: null },
  });
  assert.deepEqual(invoice.lines.map((line) => line.description), ["Delegate ticket", "VIP Pass", "Price adjustment"]);
  assert.equal(invoice.lines.reduce((sum, line) => sum + line.amount, 0), 1600);
  assert.equal(invoice.discount, 100);
  assert.equal(invoice.processingFee, 10);
  assert.equal(invoice.total, 1510);
  assert.equal(invoice.refunded, 500);
  assert.equal(invoice.status, "partially_refunded");
  assert.equal(invoice.invoiceNumber, "INV-2026-11111111");
});
