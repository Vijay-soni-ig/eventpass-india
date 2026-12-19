import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, setSubscription, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

// Tickets for an Exhibition are sold through the Event checkout. The organizer's plan (visitor limit, subscription
// status) must still apply there, exactly as it did on the legacy booking path.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const visitorUserIds: string[] = [];
const convertedOrderIds: string[] = [];

/** Older exhibition bookings as they exist now: written in the old shape, then converted into Event ticket orders. */
async function convertExhibitionBookings(exhibitionId: string) {
  const report = await convertLegacyTicketBookings({ exhibitionId });
  assert.equal(report.skipped.length, 0, JSON.stringify(report.skipped));
  const orders = await prisma.eventTicketOrder.findMany({
    where: { legacyTicketBookingId: { not: null }, event: { exhibition: { is: { id: exhibitionId } } } },
    select: { id: true },
  });
  convertedOrderIds.push(...orders.map((o) => o.id));
}

async function bulkBuyer(label: string) {
  const user = await prisma.user.create({ data: { email: `bulk-buyer-${label}-${ts}@example.com`, passwordHash: "unused", fullName: "Bulk Buyer", userType: "visitor" } });
  visitorUserIds.push(user.id);
  return user.id;
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(convertedOrderIds);
    if (visitorUserIds.length) {
      await prisma.eventTicketReservation.deleteMany({ where: { userId: { in: visitorUserIds } } });
    }
    await cleanupOrganizers(organizerIds);
    await cleanupOrphanFreePayments();
    if (visitorUserIds.length) await prisma.user.deleteMany({ where: { id: { in: visitorUserIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function createFreeEventTicket(exhibitionId: string, organizerToken: string) {
  const res = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ name: "General", price: 0, quantity: 10000 }),
  }).then((r) => r.json());
  const legacyTicketTypeId = res.ticket.id as string;
  const eventTicketType = await prisma.eventTicketType.findFirstOrThrow({ where: { legacyTicketTypeId }, include: { event: { select: { startDate: true } } } });
  return { eventTicketTypeId: eventTicketType.id, legacyTicketTypeId, visitDate: eventTicketType.event.startDate!.toISOString().slice(0, 10) };
}

/** Older bookings in the given payment state, converted into ticket orders (the state they are in today). */
async function fillConvertedBookings(exhibitionId: string, ticketTypeId: string, count: number, paymentStatus: "paid" | "failed" | "refunded" | "cancelled" = "paid") {
  const buyerUserId = await bulkBuyer(`${exhibitionId}-${paymentStatus}`);
  for (let i = 0; i < count; i++) {
    const payment = await prisma.payment.create({
      data: { amount: 0, currency: "INR", provider: "free", status: "paid", baseAmount: 0, organizerAmount: 0, pricingVersionId: "pv-legacy-unversioned" },
    });
    await prisma.ticketBooking.create({
      data: {
        exhibitionId, ticketTypeId, buyerUserId, attendeeName: `Bulk ${ts}-${i}`, attendeeEmail: `bulk-plan-${ts}-${i}@example.com`,
        quantity: 1, unitPrice: 0, amountPaid: 0, paymentStatus, paymentId: payment.id,
      },
    });
  }
  await convertExhibitionBookings(exhibitionId);
}

async function reserve(eventTicketTypeId: string, visitDate: string, label: string) {
  const email = `event-plan-${label}-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `event-plan:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Plan ${label}`, userType: "visitor", acceptedTerms: true }),
  }).then((r) => r.json());
  visitorUserIds.push(signup.user.id);
  const res = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${signup.token}` },
    body: JSON.stringify({ eventTicketTypeId, attendeeName: `Plan ${label}`, attendeeEmail: email, quantity: 1, visitDate }),
  });
  return { status: res.status, body: await res.json() };
}

test("Event checkout enforces the Free plan's 300 visitors across converted older bookings and Event holds", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "event-visitor-limit", ts);
  organizerIds.push(organizerId);
  const { eventTicketTypeId, legacyTicketTypeId, visitDate } = await createFreeEventTicket(firstExhibitionId, token);

  await fillConvertedBookings(firstExhibitionId, legacyTicketTypeId, 299);
  const at300 = await reserve(eventTicketTypeId, visitDate, "v300");
  assert.equal(at300.status, 201, JSON.stringify(at300.body)); // 300th: at the limit, allowed

  const at301 = await reserve(eventTicketTypeId, visitDate, "v301");
  assert.equal(at301.status, 409, JSON.stringify(at301.body));
  assert.equal(at301.body.error.code, "PLAN_LIMIT_EXCEEDED");
  assert.equal(at301.body.error.resource, "visitor");
  assert.equal(at301.body.error.currentUsage, 300);
  assert.equal(at301.body.error.limit, 300);
  // Converted older bookings carry a reservation each; only holds made here are counted.
  const newHolds = await prisma.eventTicketReservation.count({
    where: { eventTicketTypeId, OR: [{ orderId: null }, { order: { legacyTicketBookingId: null } }] },
  });
  assert.equal(newHolds, 1, "the blocked attempt must not hold a ticket");
});

test("Event checkout refuses new ticket holds once the organizer's subscription has expired", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "event-expired-plan", ts);
  organizerIds.push(organizerId);
  const { eventTicketTypeId, visitDate } = await createFreeEventTicket(firstExhibitionId, token);

  const before = await reserve(eventTicketTypeId, visitDate, "active");
  assert.equal(before.status, 201, JSON.stringify(before.body));

  await setSubscription(organizerId, "free", "expired");
  const after = await reserve(eventTicketTypeId, visitDate, "expired");
  assert.equal(after.status, 403, JSON.stringify(after.body));
  assert.equal(after.body.error.code, "SUBSCRIPTION_NOT_ELIGIBLE");
  assert.equal(await prisma.eventTicketReservation.count({ where: { eventTicketTypeId } }), 1, "the blocked attempt must not hold a ticket");
});

test("failed, cancelled and refunded (converted) orders do not use up the visitor limit", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "event-visitor-released", ts);
  organizerIds.push(organizerId);
  const { eventTicketTypeId, legacyTicketTypeId, visitDate } = await createFreeEventTicket(firstExhibitionId, token);

  await fillConvertedBookings(firstExhibitionId, legacyTicketTypeId, 100, "failed");
  await fillConvertedBookings(firstExhibitionId, legacyTicketTypeId, 100, "cancelled");
  await fillConvertedBookings(firstExhibitionId, legacyTicketTypeId, 100, "refunded");
  await fillConvertedBookings(firstExhibitionId, legacyTicketTypeId, 299, "paid");

  const at300 = await reserve(eventTicketTypeId, visitDate, "released-300");
  assert.equal(at300.status, 201, JSON.stringify(at300.body)); // 299 paid + this one = 300; the 300 released rows do not count
  const at301 = await reserve(eventTicketTypeId, visitDate, "released-301");
  assert.equal(at301.status, 409, JSON.stringify(at301.body));
  assert.equal(at301.body.error.currentUsage, 300);
});
