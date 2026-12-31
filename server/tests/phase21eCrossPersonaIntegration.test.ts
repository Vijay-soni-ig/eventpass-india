import { test, before, after } from "node:test";
import { openDoors } from "./helpers/phase21bFixtures";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { createExhibitionTicketOrder, deleteExhibitionTicketOrders, ticketsOfOrder } from "./helpers/exhibitionTicketOrder";
import { mockComplete, createTicketType, signupUser, cleanupOrphanPayments } from "./helpers/phase21bFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const extraUserIds: string[] = [];
const orderIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(orderIds);
    await cleanupOrphanPayments();
    await prisma.user.deleteMany({ where: { id: { in: extraUserIds } } });
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function organizerRefund(organizerToken: string, paymentId: string, idempotencyKey: string) {
  const req = await fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refund`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ reason: "CUSTOMER_REQUEST", idempotencyKey }),
  });
  const body = await req.json();
  assert.equal(req.status, 201, JSON.stringify(body));
  const complete = await fetch(`${baseUrl}/api/organizer/payments/${paymentId}/refunds/${body.refund.id}/mock-complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ outcome: "success" }),
  });
  assert.equal(complete.status, 200, JSON.stringify(await complete.json()));
  return body;
}

test("exhibition ticket orders: stock, organizer visitors, door check-in, dashboard and refund agree across personas", async () => {
  const org = await bootstrapOrganizer(baseUrl, "e2e-orders", ts);
  organizerIds.push(org.organizerId);
  const ticketTypeId = await createTicketType(baseUrl, org.token, org.firstExhibitionId, 500);
  await prisma.ticketType.update({ where: { id: ticketTypeId }, data: { quantity: 2 } });

  const visitorA = await signupUser(baseUrl, `phase21e-order-a-${ts}@example.com`, "Order Visitor A", "visitor");
  extraUserIds.push(visitorA.userId);
  const visitorB = await signupUser(baseUrl, `phase21e-order-b-${ts}@example.com`, "Order Visitor B", "visitor");
  extraUserIds.push(visitorB.userId);

  const buy = async (visitor: { userId: string; token: string }, email: string) => {
    const created = await createExhibitionTicketOrder({ buyerUserId: visitor.userId, exhibitionId: org.firstExhibitionId, ticketTypeId, attendeeName: email, attendeeEmail: email });
    orderIds.push(created.order.id);
    assert.equal(created.order.status, "PAYMENT_PENDING");
    const paid = await mockComplete(baseUrl, visitor.token, created.payment.id, "success");
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    const tickets = await ticketsOfOrder(created.order.id);
    assert.equal(tickets.length, 1, "paying issues the ticket");
    return { ...created, tickets };
  };

  const orderA = await buy(visitorA, `phase21e-order-a-${ts}@example.com`);
  const detailAfterA = await fetch(`${baseUrl}/api/public/exhibitions/${org.firstExhibitionId}`).then((r) => r.json());
  assert.equal(
    detailAfterA.exhibition.ticketTypes.find((t: { id: string }) => t.id === ticketTypeId).remaining,
    1,
    "public remaining-stock must decrease after a ticket order",
  );
  const orderB = await buy(visitorB, `phase21e-order-b-${ts}@example.com`);

  // Organizer -> Visitor: both ticket holders are on the organizer's visitor list.
  const visitors = await fetch(`${baseUrl}/api/bookings/visitors?event=exhibition:${org.firstExhibitionId}`, { headers: { Authorization: `Bearer ${org.token}` } }).then((r) => r.json());
  const seen = visitors.visitors.map((v: { id: string }) => v.id);
  assert.ok(seen.includes(orderA.tickets[0].id) && seen.includes(orderB.tickets[0].id), "organizer visitor list must show both ticket holders");

  // Door check-in by the organizer.
  await openDoors(orderA.eventId);
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: orderA.eventId, moduleType: "CHECK_IN" } },
    update: { enabled: true },
    create: { eventId: orderA.eventId, moduleType: "CHECK_IN", enabled: true },
  });
  const checkIn = (ticketId: string) => fetch(`${baseUrl}/api/event-ticket-check-ins`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${org.token}` },
    body: JSON.stringify({ ticketId, eventId: orderA.eventId }),
  }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const checkInA = await checkIn(orderA.tickets[0].id);
  assert.equal(checkInA.status, 200, JSON.stringify(checkInA.body));
  const duplicateA = await checkIn(orderA.tickets[0].id);
  assert.equal(duplicateA.status, 409, JSON.stringify(duplicateA.body));

  const dashboard = await fetch(`${baseUrl}/api/organizer/analytics/dashboard`, { headers: { Authorization: `Bearer ${org.token}` } }).then((r) => r.json());
  assert.equal(dashboard.totalCheckIns, 1, "dashboard check-in count must reflect the real scan");
  assert.equal(dashboard.totalVisitors, 2, "dashboard visitor count must reflect both paid tickets");

  // Refund visitor B: the ticket is refunded, can't be checked in, and its seat goes back on sale.
  const refundB = await organizerRefund(org.token, orderB.payment.id, `phase21e-refund-order-${ts}`);
  assert.ok(refundB.refund.id);
  const ticketBAfterRefund = await prisma.eventTicket.findUniqueOrThrow({ where: { id: orderB.tickets[0].id } });
  assert.equal(ticketBAfterRefund.status, "REFUNDED");
  const checkInRefundedB = await checkIn(orderB.tickets[0].id);
  assert.ok(checkInRefundedB.status >= 400, `a refunded ticket must never be checkable-in: ${JSON.stringify(checkInRefundedB.body)}`);

  const detailAfterRefund = await fetch(`${baseUrl}/api/public/exhibitions/${org.firstExhibitionId}`).then((r) => r.json());
  assert.equal(
    detailAfterRefund.exhibition.ticketTypes.find((t: { id: string }) => t.id === ticketTypeId).remaining,
    1,
    "refunding a ticket must release its seat back to remaining stock",
  );
});
