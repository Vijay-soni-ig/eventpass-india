import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { buildQrPayload, getEventTicketByQrPayload } from "../src/lib/eventTicketIssuance";
import { convertLegacyTicketBookings, convertRemainingLegacyTicketBookings, orderStatusForLegacyPayment, undoLegacyTicketConversion } from "../src/lib/legacyTicketConversion";
import { createLegacyTicketBooking } from "./helpers/legacyTicketBooking";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, createExhibition, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const visitorUserIds: string[] = [];
let exhibitionId = "";

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  if (exhibitionId) await undoLegacyTicketConversion({ exhibitionId });
  if (visitorUserIds.length) {
    await prisma.ticketBooking.deleteMany({ where: { buyerUserId: { in: visitorUserIds } } });
  }
  await cleanupOrganizers(organizerIds);
  if (visitorUserIds.length) await prisma.user.deleteMany({ where: { id: { in: visitorUserIds } } });
  await stop();
  await prisma.$disconnect();
});

test("old payment states map to the order state the Event checkout would have reached", () => {
  assert.equal(orderStatusForLegacyPayment("paid"), "PAID");
  assert.equal(orderStatusForLegacyPayment("partially_refunded"), "PAID");
  assert.equal(orderStatusForLegacyPayment("refunded"), "REFUNDED");
  assert.equal(orderStatusForLegacyPayment("failed"), "FAILED");
  assert.equal(orderStatusForLegacyPayment("cancelled"), "CANCELLED");
  assert.equal(orderStatusForLegacyPayment("created"), "PAYMENT_PENDING");
  assert.equal(orderStatusForLegacyPayment("pending"), "PAYMENT_PENDING");
});

test("old exhibition bookings become Event orders with one ticket per person, and the conversion can be undone", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "legacy-convert", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const created = await createExhibition(baseUrl, owner.token, "Legacy Conversion Expo", {
    status: "live",
    visibility: "public",
    startDate: "2030-03-01",
    endDate: "2030-03-03",
    venue: "Conversion Hall",
    city: "Pune",
    ticketTypes: [
      { name: "Free Pass", price: 0, quantity: 50, taxPercent: 0, visible: true },
      { name: "Paid Pass", price: 250, quantity: 50, taxPercent: 0, visible: true },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  exhibitionId = created.body.exhibition.id;
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId, "the exhibition has a linked event");
  const [freeType, paidType] = created.body.exhibition.ticketTypes as Array<{ id: string; name: string }>;

  const visitor = await signupUser(baseUrl, `legacy-convert-${ts}@example.com`, "Asha Rao", "visitor");
  visitorUserIds.push(visitor.userId);

  // 1. A free single ticket with a visit date.
  const free = await createLegacyTicketBooking({
    buyerUserId: visitor.userId, exhibitionId, ticketTypeId: freeType.id,
    attendeeName: "Asha Rao", attendeeEmail: `legacy-convert-${ts}@example.com`, visitDate: "2030-03-02",
  });
  // 2. A paid group of three, checked in once at the door by a scanner whose account is gone.
  const group = await createLegacyTicketBooking({
    buyerUserId: visitor.userId, exhibitionId, ticketTypeId: paidType.id, quantity: 3,
    attendeeName: "Asha Rao", attendeeEmail: `legacy-convert-${ts}@example.com`,
  });
  await prisma.payment.update({ where: { id: group.payment.id }, data: { status: "paid" } });
  const checkInTime = new Date("2030-03-01T05:00:00.000Z");
  await prisma.ticketBooking.update({
    where: { id: group.booking.id },
    data: { paymentStatus: "paid", checkInStatus: true, checkInTime, checkIns: { create: { scannedByUserId: null, method: "manual", scannedAt: checkInTime } } },
  });
  // 3. A refunded booking, made without an account but by an email that has one.
  const refunded = await createLegacyTicketBooking({
    buyerUserId: visitor.userId, exhibitionId, ticketTypeId: paidType.id,
    attendeeName: "Asha Rao", attendeeEmail: `LEGACY-CONVERT-${ts}@example.com`,
  });
  await prisma.payment.update({ where: { id: refunded.payment.id }, data: { status: "refunded" } });
  await prisma.ticketBooking.update({ where: { id: refunded.booking.id }, data: { paymentStatus: "refunded", buyerUserId: null } });
  // 4. A checkout that was never paid.
  const unpaid = await createLegacyTicketBooking({
    buyerUserId: visitor.userId, exhibitionId, ticketTypeId: paidType.id,
    attendeeName: "Asha Rao", attendeeEmail: `legacy-convert-${ts}@example.com`,
  });

  const dry = await convertLegacyTicketBookings({ exhibitionId, dryRun: true });
  assert.equal(dry.converted, 4);
  assert.deepEqual(dry.skipped, []);
  assert.equal(await prisma.eventTicketOrder.count({ where: { eventId: exhibition.eventId! } }), 0, "a dry run writes nothing");

  const report = await convertLegacyTicketBookings({ exhibitionId });
  assert.equal(report.converted, 4);
  assert.deepEqual(report.before, report.after, "totals read back from the new rows equal the old bookings");
  assert.deepEqual(report.after, { orders: 4, tickets: 5, amount: 1250, checkedInTickets: 3, checkIns: 3 });

  const orders = await prisma.eventTicketOrder.findMany({
    where: { eventId: exhibition.eventId! },
    include: { tickets: { include: { checkIns: true } }, reservations: true },
  });
  const byBooking = new Map(orders.map((order) => [order.legacyTicketBookingId, order]));

  const freeOrder = byBooking.get(free.booking.id)!;
  assert.equal(freeOrder.status, "PAID");
  assert.equal(freeOrder.paymentId, free.payment.id, "the booking's own payment moves to the order");
  assert.equal(freeOrder.tickets.length, 1);
  assert.equal(freeOrder.tickets[0].status, "ACTIVE");
  assert.equal(freeOrder.tickets[0].legacyQrCode, free.booking.qrCode, "the old QR stays valid on the ticket");
  assert.equal(freeOrder.reservations[0].visitDate?.toISOString().slice(0, 10), "2030-03-02");
  assert.equal(freeOrder.reservations[0].status, "CONVERTED");

  const groupOrder = byBooking.get(group.booking.id)!;
  assert.equal(groupOrder.status, "PAID");
  assert.equal(Number(groupOrder.subtotal), 750);
  assert.equal(groupOrder.tickets.length, 3, "one ticket per person");
  assert.ok(groupOrder.tickets.every((ticket) => ticket.status === "USED" && ticket.checkedInAt?.getTime() === checkInTime.getTime()));
  assert.equal(groupOrder.tickets.filter((ticket) => ticket.legacyQrCode).length, 1, "the group QR sits on the first ticket only");
  const scans = groupOrder.tickets.flatMap((ticket) => ticket.checkIns);
  assert.equal(scans.length, 3);
  assert.ok(scans.every((scan) => scan.scannedByUserId === owner.userId && scan.method === "MANUAL"), "a lost scanner is credited to the organizer's owner");
  assert.equal(new Set(groupOrder.tickets.map((ticket) => ticket.ticketCode)).size, 3);
  const second = groupOrder.tickets[1];
  assert.equal((await getEventTicketByQrPayload(buildQrPayload(second.id, second.ticketCode)))?.id, second.id, "each new ticket has a working QR");

  const refundedOrder = byBooking.get(refunded.booking.id)!;
  assert.equal(refundedOrder.status, "REFUNDED");
  assert.equal(refundedOrder.userId, visitor.userId, "matched to the account by email");
  assert.equal(refundedOrder.tickets[0].status, "REFUNDED");

  const unpaidOrder = byBooking.get(unpaid.booking.id)!;
  assert.equal(unpaidOrder.status, "PAYMENT_PENDING");
  assert.equal(unpaidOrder.tickets.length, 0, "an unpaid checkout issues no tickets");
  assert.equal(unpaidOrder.reservations[0].status, "EXPIRED");

  const again = await convertLegacyTicketBookings({ exhibitionId });
  assert.equal(again.converted, 0);
  assert.equal(again.examined, 0, "running twice changes nothing: converted bookings are no longer in the old table");

  assert.equal(await prisma.ticketBooking.count({ where: { exhibitionId } }), 0, "converted bookings leave the old table, so nothing counts them twice");
  assert.equal(await prisma.checkIn.count({ where: { ticketBookingId: group.booking.id } }), 0);
  assert.equal(await prisma.legacyTicketBookingArchive.count({ where: { id: { in: [free.booking.id, group.booking.id, refunded.booking.id, unpaid.booking.id] } } }), 4);
  assert.equal(await prisma.payment.count({ where: { id: group.payment.id, ticketBooking: { isNot: null } } }), 0, "the payment now belongs to the order alone");

  const undone = await undoLegacyTicketConversion({ exhibitionId });
  assert.equal(undone.orders, 4);
  const restored = await prisma.ticketBooking.findUniqueOrThrow({ where: { id: group.booking.id }, include: { checkIns: true } });
  assert.equal(restored.quantity, 3);
  assert.equal(restored.checkInStatus, true);
  assert.equal(restored.qrCode, group.booking.qrCode);
  assert.equal(restored.paymentId, group.payment.id);
  assert.equal(restored.checkIns.length, 1, "door scans come back with the booking");
  assert.equal((await prisma.ticketBooking.findUniqueOrThrow({ where: { id: refunded.booking.id } })).buyerUserId, null, "restored exactly, not as converted");
  assert.equal(await prisma.legacyTicketBookingArchive.count({ where: { orderId: { in: orders.map((order) => order.id) } } }), 0);
  assert.equal(await prisma.eventTicketOrder.count({ where: { eventId: exhibition.eventId! } }), 0);
  assert.equal(await prisma.eventTicket.count({ where: { eventId: exhibition.eventId! } }), 0);
  assert.equal(await prisma.payment.count({ where: { id: { in: [free.payment.id, group.payment.id, refunded.payment.id, unpaid.payment.id] } } }), 4, "the bookings' payments stay");
});

test("a booking with no account to own it is reported and left alone", async () => {
  const report = await convertLegacyTicketBookings({ exhibitionId, dryRun: true });
  assert.deepEqual(report.skipped, []);
  const orphan = await prisma.ticketBooking.findFirstOrThrow({ where: { exhibitionId }, orderBy: { createdAt: "asc" } });
  await prisma.ticketBooking.update({ where: { id: orphan.id }, data: { buyerUserId: null, attendeeEmail: `nobody-${ts}@example.com` } });
  const skipped = await convertLegacyTicketBookings({ exhibitionId, dryRun: true });
  assert.deepEqual(skipped.skipped, [{ bookingId: orphan.id, reason: "no_buyer_account" }]);
  assert.equal(skipped.converted, 3);
});

test("the API's start-up run converts what is left once, even when two instances start together", async () => {
  const [first, second] = await Promise.all([
    convertRemainingLegacyTicketBookings({ exhibitionId }),
    convertRemainingLegacyTicketBookings({ exhibitionId }),
  ]);
  const reports = [first, second].filter((report) => report !== null);
  assert.equal(reports.reduce((sum, report) => sum + report!.converted, 0), 3, "three bookings converted, by one instance");
  assert.equal(await prisma.ticketBooking.count({ where: { exhibitionId } }), 1, "the booking with no account stays for a person to look at");
  assert.equal(await prisma.eventTicketOrder.count({ where: { legacyTicketBookingId: { not: null }, event: { exhibition: { id: exhibitionId } } } }), 3);
  const again = await convertRemainingLegacyTicketBookings({ exhibitionId });
  assert.equal(again?.converted ?? 0, 0, "a restart converts nothing new");
});
