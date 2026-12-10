import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { buildQrPayload } from "../src/lib/eventTicketIssuance";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
let visitorUserId: string | undefined;
let otherVisitorUserId: string | undefined;
let eventId: string | undefined;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  if (eventId) {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId }, select: { id: true, paymentId: true } });
    const orderIds = orders.map((order) => order.id);
    const paymentIds = orders.map((order) => order.paymentId);
    await prisma.eventTicketCheckIn.deleteMany({ where: { eventId } });
    if (orderIds.length) await prisma.eventTicket.deleteMany({ where: { eventTicketOrderId: { in: orderIds } } });
    if (orderIds.length) await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orderIds } } });
    if (paymentIds.length) {
      await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
      await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    }
    await prisma.eventTicketReservation.deleteMany({ where: { eventId } });
    await prisma.eventTicketType.deleteMany({ where: { eventId } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId } });
    await prisma.event.deleteMany({ where: { id: eventId } });
  }
  if (visitorUserId) await prisma.user.deleteMany({ where: { id: visitorUserId } });
  if (otherVisitorUserId) await prisma.user.deleteMany({ where: { id: otherVisitorUserId } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("organizer payment detail and refund endpoints isolate universal event-ticket order payments by tenant", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "event-order-payment-owner-" + ts, ts);
  const other = await bootstrapOrganizer(baseUrl, "event-order-payment-other-" + ts, ts + 1);
  organizerIds.push(owner.organizerId, other.organizerId);
  await setSubscription(owner.organizerId, "enterprise", "active");
  await setSubscription(other.organizerId, "enterprise", "active");

  const event = await prisma.event.create({
    data: {
      organizerId: owner.organizerId,
      ownerId: owner.userId,
      title: "Universal Event Payment Isolation " + ts,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date(),
      endDate: new Date(),
      moduleEnablements: { create: { moduleType: "TICKETING", enabled: true } },
    },
  });
  eventId = event.id;

  const ticketType = await prisma.eventTicketType.create({
    data: { eventId, name: "Paid Test Ticket", price: 500, currency: "INR", capacity: 5, maxPerOrder: 2, status: "ACTIVE" },
  });
  const visitor = await signupUser(baseUrl, "event-order-payment-visitor-" + ts + "@example.com", "Event Payment Visitor", "visitor");
  visitorUserId = visitor.userId;
  const otherVisitor = await signupUser(baseUrl, "event-order-payment-other-visitor-" + ts + "@example.com", "Other Event Payment Visitor", "visitor");
  otherVisitorUserId = otherVisitor.userId;
  const reservation = await prisma.eventTicketReservation.create({
    data: {
      eventId,
      eventTicketTypeId: ticketType.id,
      userId: visitor.userId,
      attendeeName: "Event Payment Visitor",
      attendeeEmail: "event-order-payment-visitor-" + ts + "@example.com",
      quantity: 1,
      unitPrice: 500,
      currency: "INR",
      status: "ACTIVE",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });

  const orderResponse = await fetch(baseUrl + "/api/event-ticket-orders", {
    method: "POST",
    headers: { Authorization: "Bearer " + visitor.token, "Content-Type": "application/json" },
    body: JSON.stringify({ reservationId: reservation.id }),
  });
  const orderBody = await orderResponse.json();
  assert.equal(orderResponse.status, 201, JSON.stringify(orderBody));
  assert.ok(orderBody.payment?.id, "paid universal ticket order should create a payment");
  const paymentId = orderBody.payment.id as string;

  const ownerPaymentList = await fetch(baseUrl + "/api/organizer/payments", {
    headers: { Authorization: "Bearer " + owner.token },
  });
  assert.equal(ownerPaymentList.status, 200, await ownerPaymentList.clone().text());
  const ownerPaymentListBody = await ownerPaymentList.json();
  const listedOrder = ownerPaymentListBody.eventTicketOrders.find((row: {
    paymentId: string;
    event: { id: string; title: string };
    reservations: { attendeeEmail: string; quantity: number; eventTicketType: { name: string } }[];
    payment: { id: string; status: string };
  }) => row.paymentId === paymentId);
  assert.ok(listedOrder, "the owning organizer must see the Universal Event ticket payment in the organizer payment list");
  assert.equal(listedOrder.event.id, eventId);
  assert.equal(listedOrder.event.title, "Universal Event Payment Isolation " + ts);
  assert.equal(listedOrder.reservations[0].attendeeEmail, "event-order-payment-visitor-" + ts + "@example.com");
  assert.equal(listedOrder.reservations[0].eventTicketType.name, "Paid Test Ticket");
  assert.equal(listedOrder.payment.id, paymentId);

  const otherPaymentList = await fetch(baseUrl + "/api/organizer/payments", {
    headers: { Authorization: "Bearer " + other.token },
  });
  assert.equal(otherPaymentList.status, 200, await otherPaymentList.clone().text());
  const otherPaymentListBody = await otherPaymentList.json();
  assert.ok(
    otherPaymentListBody.eventTicketOrders.every((row: { paymentId: string }) => row.paymentId !== paymentId),
    "another organizer must not see this Event ticket payment",
  );

  const ownerPaymentDetail = await fetch(baseUrl + "/api/organizer/payments/" + paymentId, {
    headers: { Authorization: "Bearer " + owner.token },
  });
  assert.equal(ownerPaymentDetail.status, 200, await ownerPaymentDetail.clone().text());
  assert.equal((await ownerPaymentDetail.json()).payment.id, paymentId);

  const paymentBeforeUnauthorizedAccess = await prisma.payment.findUniqueOrThrow({
    where: { id: paymentId },
    select: { status: true, providerOrderId: true },
  });
  assert.equal(paymentBeforeUnauthorizedAccess.status, "created");
  assert.ok(paymentBeforeUnauthorizedAccess.providerOrderId);

  const visitorPaymentRead = await fetch(baseUrl + "/api/payments/" + paymentId, {
    headers: { Authorization: "Bearer " + visitor.token },
  });
  assert.equal(visitorPaymentRead.status, 200, await visitorPaymentRead.clone().text());
  assert.equal((await visitorPaymentRead.json()).payment.id, paymentId);

  const otherVisitorPaymentRead = await fetch(baseUrl + "/api/payments/" + paymentId, {
    headers: { Authorization: "Bearer " + otherVisitor.token },
  });
  assert.equal(otherVisitorPaymentRead.status, 404);
  assert.deepEqual(await otherVisitorPaymentRead.json(), { error: "Payment not found" });

  const otherVisitorVerify = await fetch(baseUrl + "/api/payments/" + paymentId + "/verify", {
    method: "POST",
    headers: { Authorization: "Bearer " + otherVisitor.token, "Content-Type": "application/json" },
    body: JSON.stringify({
      providerOrderId: paymentBeforeUnauthorizedAccess.providerOrderId,
      providerPaymentId: "cross-user-event-order-payment-" + ts,
      signature: "invalid",
    }),
  });
  assert.equal(otherVisitorVerify.status, 404, "cross-user verification must be denied before signature evaluation");

  const otherVisitorMockCompletion = await fetch(baseUrl + "/api/payments/" + paymentId + "/mock-complete", {
    method: "POST",
    headers: { Authorization: "Bearer " + otherVisitor.token, "Content-Type": "application/json" },
    body: JSON.stringify({ outcome: "success" }),
  });
  assert.equal(otherVisitorMockCompletion.status, 404, "cross-user mock completion must not settle another visitor's Event payment");

  const paymentAfterUnauthorizedAccess = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(paymentAfterUnauthorizedAccess.status, "created");
  assert.equal(paymentAfterUnauthorizedAccess.providerPaymentId, null);
  assert.equal(await prisma.eventTicket.count({ where: { eventTicketOrder: { paymentId } } }), 0);
  assert.equal(await prisma.paymentEvent.count({ where: { paymentId } }), 0);

  const detail = await fetch(baseUrl + "/api/organizer/payments/" + paymentId, {
    headers: { Authorization: "Bearer " + other.token },
  });
  assert.equal(detail.status, 404);
  assert.deepEqual(await detail.json(), { error: "Payment not found" });

  const refunds = await fetch(baseUrl + "/api/organizer/payments/" + paymentId + "/refunds", {
    headers: { Authorization: "Bearer " + other.token },
  });
  assert.equal(refunds.status, 404);

  const refund = await fetch(baseUrl + "/api/organizer/payments/" + paymentId + "/refund", {
    method: "POST",
    headers: { Authorization: "Bearer " + other.token, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "CUSTOMER_REQUEST", idempotencyKey: "event-order-cross-tenant-" + ts }),
  });
  assert.equal(refund.status, 404);

  const unchanged = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  assert.equal(unchanged.status, "created", "rejected cross-tenant requests must leave the payment in its original created state");
  assert.equal(Number(unchanged.refundedAmount), 0);
  assert.equal(await prisma.refund.count({ where: { paymentId } }), 0);

  // Universal ticket refunds must be full refunds and revoke issued admission rights.
  const paymentCompletion = await fetch(baseUrl + "/api/payments/" + paymentId + "/mock-complete", {
    method: "POST",
    headers: { Authorization: "Bearer " + visitor.token, "Content-Type": "application/json" },
    body: JSON.stringify({ outcome: "success" }),
  });
  assert.equal(paymentCompletion.status, 200, await paymentCompletion.text());
  const paidTickets = await prisma.eventTicket.findMany({ where: { eventTicketOrder: { paymentId } } });
  assert.equal(paidTickets.length, 1, "successful universal ticket payment should issue one ticket");

  const partialRefund = await fetch(baseUrl + "/api/organizer/payments/" + paymentId + "/refund", {
    method: "POST",
    headers: { Authorization: "Bearer " + owner.token, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: 100, reason: "CUSTOMER_REQUEST", idempotencyKey: "event-order-partial-refund-" + ts }),
  });
  const partialRefundBody = await partialRefund.json();
  assert.equal(partialRefund.status, 400, JSON.stringify(partialRefundBody));
  assert.equal(partialRefundBody.code, "INVALID_AMOUNT");
  assert.equal(await prisma.refund.count({ where: { paymentId } }), 0, "rejected partial refund must not create a refund row");

  const fullRefund = await fetch(baseUrl + "/api/organizer/payments/" + paymentId + "/refund", {
    method: "POST",
    headers: { Authorization: "Bearer " + owner.token, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "CUSTOMER_REQUEST", idempotencyKey: "event-order-full-refund-" + ts }),
  });
  const fullRefundBody = await fullRefund.json();
  assert.equal(fullRefund.status, 201, JSON.stringify(fullRefundBody));
  assert.equal(fullRefundBody.refund.status, "PROCESSING");

  const finalized = await fetch(
    baseUrl + "/api/organizer/payments/" + paymentId + "/refunds/" + fullRefundBody.refund.id + "/mock-complete",
    {
      method: "POST",
      headers: { Authorization: "Bearer " + owner.token, "Content-Type": "application/json" },
      body: JSON.stringify({ outcome: "success" }),
    },
  );
  const finalBody = await finalized.json();
  assert.equal(finalized.status, 200, JSON.stringify(finalBody));
  assert.equal(finalBody.payment.status, "refunded");
  assert.equal(Number(finalBody.payment.refundedAmount), 500);
  const [finalOrder, finalTickets] = await Promise.all([
    prisma.eventTicketOrder.findFirstOrThrow({ where: { paymentId } }),
    prisma.eventTicket.findMany({ where: { eventTicketOrder: { paymentId } } }),
  ]);
  assert.equal(finalOrder.status, "REFUNDED");
  assert.equal(finalTickets.length, 1);
  assert.equal(finalTickets[0].status, "REFUNDED", "fully refunded universal ticket must no longer be usable for admission");

  // A ticket already used for admission must not be refunded through the standard organizer flow.
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId, moduleType: "CHECK_IN" } },
    create: { eventId, moduleType: "CHECK_IN", enabled: true },
    update: { enabled: true },
  });
  const usedReservation = await prisma.eventTicketReservation.create({
    data: {
      eventId,
      eventTicketTypeId: ticketType.id,
      userId: visitor.userId,
      attendeeName: "Checked-in Event Payment Visitor",
      attendeeEmail: "event-order-payment-visitor-" + ts + "@example.com",
      quantity: 1,
      unitPrice: 500,
      currency: "INR",
      status: "ACTIVE",
      expiresAt: new Date(Date.now() + 10 * 60_000),
    },
  });
  const usedOrderResponse = await fetch(baseUrl + "/api/event-ticket-orders", {
    method: "POST",
    headers: { Authorization: "Bearer " + visitor.token, "Content-Type": "application/json" },
    body: JSON.stringify({ reservationId: usedReservation.id }),
  });
  const usedOrderBody = await usedOrderResponse.json();
  assert.equal(usedOrderResponse.status, 201, JSON.stringify(usedOrderBody));
  const usedPaymentId = usedOrderBody.payment.id as string;

  const usedPaymentCompletion = await fetch(baseUrl + "/api/payments/" + usedPaymentId + "/mock-complete", {
    method: "POST",
    headers: { Authorization: "Bearer " + visitor.token, "Content-Type": "application/json" },
    body: JSON.stringify({ outcome: "success" }),
  });
  const usedPaymentCompletionBody = await usedPaymentCompletion.json();
  assert.equal(usedPaymentCompletion.status, 200, JSON.stringify(usedPaymentCompletionBody));

  const usedTicket = await prisma.eventTicket.findFirstOrThrow({
    where: { eventTicketOrder: { paymentId: usedPaymentId } },
    select: { id: true, ticketCode: true, status: true },
  });
  const checkIn = await fetch(baseUrl + "/api/event-ticket-check-ins", {
    method: "POST",
    headers: { Authorization: "Bearer " + owner.token, "Content-Type": "application/json" },
    body: JSON.stringify({ qrPayload: buildQrPayload(usedTicket.id, usedTicket.ticketCode), eventId }),
  });
  const checkInBody = await checkIn.json();
  assert.equal(checkIn.status, 200, JSON.stringify(checkInBody));
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: usedTicket.id } })).status, "USED");

  const usedTicketRefund = await fetch(baseUrl + "/api/organizer/payments/" + usedPaymentId + "/refund", {
    method: "POST",
    headers: { Authorization: "Bearer " + owner.token, "Content-Type": "application/json" },
    body: JSON.stringify({ reason: "CUSTOMER_REQUEST", idempotencyKey: "event-order-used-ticket-refund-" + ts }),
  });
  const usedTicketRefundBody = await usedTicketRefund.json();
  assert.equal(usedTicketRefund.status, 400, JSON.stringify(usedTicketRefundBody));
  assert.equal(usedTicketRefundBody.code, "PAYMENT_NOT_REFUNDABLE");
  assert.equal(await prisma.refund.count({ where: { paymentId: usedPaymentId } }), 0, "rejected refund must not create a refund row");
  const [unchangedUsedPayment, unchangedUsedOrder, unchangedUsedTicket] = await Promise.all([
    prisma.payment.findUniqueOrThrow({ where: { id: usedPaymentId } }),
    prisma.eventTicketOrder.findFirstOrThrow({ where: { paymentId: usedPaymentId } }),
    prisma.eventTicket.findUniqueOrThrow({ where: { id: usedTicket.id } }),
  ]);
  assert.equal(unchangedUsedPayment.status, "paid");
  assert.equal(Number(unchangedUsedPayment.refundedAmount), 0);
  assert.equal(unchangedUsedOrder.status, "PAID");
  assert.equal(unchangedUsedTicket.status, "USED");

});
