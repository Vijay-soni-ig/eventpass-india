import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, setSubscription, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";

// Tickets for an Exhibition are sold through the Event checkout. The organizer's plan (visitor limit, subscription
// status) must still apply there, exactly as it did on the legacy booking path.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const visitorUserIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  if (visitorUserIds.length) {
    await prisma.eventTicketReservation.deleteMany({ where: { userId: { in: visitorUserIds } } });
  }
  await cleanupOrganizers(organizerIds);
  await cleanupOrphanFreePayments();
  if (visitorUserIds.length) await prisma.user.deleteMany({ where: { id: { in: visitorUserIds } } });
  await stop();
  await prisma.$disconnect();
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

async function fillLegacyBookings(exhibitionId: string, ticketTypeId: string, count: number, paymentStatus: "paid" | "failed" | "refunded" | "cancelled" = "paid") {
  for (let i = 0; i < count; i++) {
    const payment = await prisma.payment.create({
      data: { amount: 0, currency: "INR", provider: "free", status: "paid", baseAmount: 0, organizerAmount: 0, pricingVersionId: "pv-legacy-unversioned" },
    });
    await prisma.ticketBooking.create({
      data: {
        exhibitionId, ticketTypeId, attendeeName: `Bulk ${ts}-${i}`, attendeeEmail: `bulk-plan-${ts}-${i}@example.com`,
        quantity: 1, unitPrice: 0, amountPaid: 0, paymentStatus, paymentId: payment.id,
      },
    });
  }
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

test("Event checkout enforces the Free plan's 300 visitors across legacy bookings and Event holds", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "event-visitor-limit", ts);
  organizerIds.push(organizerId);
  const { eventTicketTypeId, legacyTicketTypeId, visitDate } = await createFreeEventTicket(firstExhibitionId, token);

  await fillLegacyBookings(firstExhibitionId, legacyTicketTypeId, 299);
  const at300 = await reserve(eventTicketTypeId, visitDate, "v300");
  assert.equal(at300.status, 201, JSON.stringify(at300.body)); // 300th: at the limit, allowed

  const at301 = await reserve(eventTicketTypeId, visitDate, "v301");
  assert.equal(at301.status, 409, JSON.stringify(at301.body));
  assert.equal(at301.body.error.code, "PLAN_LIMIT_EXCEEDED");
  assert.equal(at301.body.error.resource, "visitor");
  assert.equal(at301.body.error.currentUsage, 300);
  assert.equal(at301.body.error.limit, 300);
  assert.equal(await prisma.eventTicketReservation.count({ where: { eventTicketTypeId } }), 1, "the blocked attempt must not hold a ticket");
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

test("failed, cancelled and refunded bookings do not use up the visitor limit", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "event-visitor-released", ts);
  organizerIds.push(organizerId);
  const { eventTicketTypeId, legacyTicketTypeId, visitDate } = await createFreeEventTicket(firstExhibitionId, token);

  await fillLegacyBookings(firstExhibitionId, legacyTicketTypeId, 100, "failed");
  await fillLegacyBookings(firstExhibitionId, legacyTicketTypeId, 100, "cancelled");
  await fillLegacyBookings(firstExhibitionId, legacyTicketTypeId, 100, "refunded");
  await fillLegacyBookings(firstExhibitionId, legacyTicketTypeId, 299, "paid");

  const at300 = await reserve(eventTicketTypeId, visitDate, "released-300");
  assert.equal(at300.status, 201, JSON.stringify(at300.body)); // 299 paid + this one = 300; the 300 released rows do not count
  const at301 = await reserve(eventTicketTypeId, visitDate, "released-301");
  assert.equal(at301.status, 409, JSON.stringify(at301.body));
  assert.equal(at301.body.error.currentUsage, 300);
});
