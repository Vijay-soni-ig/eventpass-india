import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";

// The platform payments list named only older ticket bookings and stalls: an Event checkout payment (how visitors
// buy now) showed "—" and could not be found by the event's name.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const cleanup: { orders: string[]; reservations: string[]; payments: string[] } = { orders: [], reservations: [], payments: [] };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.eventTicketReservation.deleteMany({ where: { id: { in: cleanup.reservations } } });
  await prisma.eventTicketOrder.deleteMany({ where: { id: { in: cleanup.orders } } });
  await prisma.payment.deleteMany({ where: { id: { in: cleanup.payments } } });
  await cleanupOrganizers(organizerIds);
  await cleanupOrphanFreePayments();
  await stop();
  await prisma.$disconnect();
});

test("an Event checkout payment is named after its event and found by it", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "platform-pay-names", ts);
  organizerIds.push(owner.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true, name: true } });
  const eventId = exhibition.eventId!;
  const uniqueName = `Payments Named Expo ${ts}`;
  await prisma.exhibition.update({ where: { id: owner.firstExhibitionId }, data: { name: uniqueName } });
  await prisma.event.update({ where: { id: eventId }, data: { title: uniqueName } });
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId } });
  const eventType = await prisma.eventTicketType.findUniqueOrThrow({ where: { legacyTicketTypeId: legacyType.id } });

  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({
    data: { amount: 300, baseAmount: 300, organizerAmount: 300, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id },
  });
  cleanup.payments.push(payment.id);
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: eventType.id, userId: owner.userId, attendeeName: "Payer", attendeeEmail: `payer-${ts}@example.com`, quantity: 1, unitPrice: 300, currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000) },
  });
  cleanup.reservations.push(reservation.id);
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, reservations: { connect: { id: reservation.id } }, userId: owner.userId, paymentId: payment.id, quantity: 1, unitPrice: 300, subtotal: 300, totalAmount: 300, currency: "INR", status: "PAID" },
  });
  cleanup.orders.push(order.id);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  }).then((r) => r.json());
  const res = await fetch(`${baseUrl}/api/platform/payments?search=${encodeURIComponent(uniqueName)}&page=1`, { headers: { Authorization: `Bearer ${login.token}` } });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  const row = body.payments.find((p: { id: string }) => p.id === payment.id);
  assert.ok(row, "found by the event's name");
  assert.equal(row.kind, "ticket");
  assert.equal(row.forName, uniqueName);
});
