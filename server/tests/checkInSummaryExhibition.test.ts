import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";

// The check-in screen's tiles counted only Event checkout tickets, so an exhibition's older bookings (which the same
// scanner checks in) were missing, and the rate counted refunded tickets as no-shows.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const cleanup: { tickets: string[]; orders: string[]; reservations: string[]; payments: string[] } = { tickets: [], orders: [], reservations: [], payments: [] };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.eventTicket.deleteMany({ where: { id: { in: cleanup.tickets } } });
  await prisma.eventTicketReservation.deleteMany({ where: { id: { in: cleanup.reservations } } });
  await prisma.eventTicketOrder.deleteMany({ where: { id: { in: cleanup.orders } } });
  await prisma.payment.deleteMany({ where: { id: { in: cleanup.payments } } });
  await cleanupOrganizers(organizerIds);
  await cleanupOrphanFreePayments();
  await stop();
  await prisma.$disconnect();
});

test("the check-in summary counts an exhibition's older bookings and leaves refunds out of the rate", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "checkin-summary-exh", ts);
  organizerIds.push(owner.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true } });
  const eventId = exhibition.eventId!;
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId, moduleType: "CHECK_IN" } },
    update: { enabled: true },
    create: { eventId, moduleType: "CHECK_IN", enabled: true },
  });
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId } });

  // Older bookings: one checked in, one not yet, one refunded.
  const booking = (data: Partial<{ paymentStatus: "paid" | "refunded"; checkInStatus: boolean; name: string }>) =>
    prisma.ticketBooking.create({
      data: {
        exhibitionId: owner.firstExhibitionId, ticketTypeId: legacyType.id, quantity: 1, unitPrice: 0, amountPaid: 0,
        paymentStatus: data.paymentStatus ?? "paid", checkInStatus: data.checkInStatus ?? false, attendeeName: data.name ?? "Older",
      },
    });
  const arrived = await booking({ checkInStatus: true, name: "Older Arrived" });
  await prisma.checkIn.create({ data: { ticketBookingId: arrived.id, method: "qr" } });
  await booking({ name: "Older Waiting" });
  await booking({ paymentStatus: "refunded", name: "Older Refunded" });

  // Event checkout: one ticket used, one refunded.
  const eventType = await prisma.eventTicketType.findUniqueOrThrow({ where: { legacyTicketTypeId: legacyType.id } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({
    data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "free", status: "paid", pricingVersionId: pricingVersion.id },
  });
  cleanup.payments.push(payment.id);
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: eventType.id, userId: owner.userId, attendeeName: "Checkout", attendeeEmail: `checkin-${ts}@example.com`, quantity: 2, unitPrice: 0, currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000) },
  });
  cleanup.reservations.push(reservation.id);
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, reservations: { connect: { id: reservation.id } }, userId: owner.userId, paymentId: payment.id, quantity: 2, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" },
  });
  cleanup.orders.push(order.id);
  for (const status of ["USED", "REFUNDED"] as const) {
    const ticket = await prisma.eventTicket.create({
      data: { eventId, eventTicketOrderId: order.id, eventTicketTypeId: eventType.id, userId: owner.userId, attendeeName: "Checkout", attendeeEmail: `checkin-${ts}@example.com`, ticketCode: `CS${ts}${status}`.slice(0, 30), qrTokenHash: crypto.randomUUID(), status },
    });
    cleanup.tickets.push(ticket.id);
  }

  const res = await fetch(`${baseUrl}/api/event-ticket-check-ins/summary?eventId=${eventId}`, { headers: { Authorization: `Bearer ${owner.token}` } });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  assert.equal(body.counts.used, 2, "the older booking checked in + the used checkout ticket");
  assert.equal(body.counts.active, 1, "the older booking not checked in yet");
  assert.equal(body.counts.refunded, 2, "one of each kind");
  assert.equal(body.counts.checkInRate, 66.67, "2 of 3 valid tickets; refunded ones are not no-shows");
  assert.ok(body.recentScans.some((scan: { eventTicket: { attendeeName: string } }) => scan.eventTicket.attendeeName === "Older Arrived"), "older check-ins show in recent scans");

  // "Find a ticket" finds an older booking too, with the QR code the scanner checks it in by.
  const lookup = await fetch(`${baseUrl}/api/event-ticket-check-ins/lookup?eventId=${eventId}&q=${encodeURIComponent("Older Waiting")}`, { headers: { Authorization: `Bearer ${owner.token}` } });
  const found = await lookup.json();
  assert.equal(lookup.status, 200, JSON.stringify(found));
  const row = found.tickets.find((t: { attendeeName: string }) => t.attendeeName === "Older Waiting");
  assert.ok(row, "the older booking is found by name");
  assert.equal(row.source, "booking");
  assert.equal(row.status, "ACTIVE");
  assert.ok(row.qrCode, "with its QR code");
  const byReference = await fetch(`${baseUrl}/api/event-ticket-check-ins/lookup?eventId=${eventId}&q=${row.ticketCode}`, { headers: { Authorization: `Bearer ${owner.token}` } }).then((r) => r.json());
  assert.ok(byReference.tickets.some((t: { id: string }) => t.id === row.id), "and by its 8-character reference");
});
