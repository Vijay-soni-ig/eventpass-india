import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { countVisitorUsage, getOrganizerEntitlement } from "../src/lib/entitlementService";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

// The plan screen and the platform's subscription list must show the same visitor usage the limit is enforced with:
// older bookings plus Event checkout orders and holds. They used to count older bookings only.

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
    if (visitorUserIds.length) await prisma.eventTicketReservation.deleteMany({ where: { userId: { in: visitorUserIds } } });
    await cleanupOrganizers(organizerIds);
    await cleanupOrphanFreePayments();
    if (visitorUserIds.length) await prisma.user.deleteMany({ where: { id: { in: visitorUserIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function login(email: string) {
  const r = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "DevPassword123!" }),
  }).then((res) => res.json());
  assert.ok(r.token, `login must succeed for ${email}`);
  return r.token as string;
}

test("visitor usage counts Event checkout holds and orders wherever it is shown", async () => {
  const { organizerId, token, firstExhibitionId } = await bootstrapOrganizer(baseUrl, "visitor-usage-one", ts);
  organizerIds.push(organizerId);

  // A free ticket type, mirrored onto the exhibition's Event for its checkout.
  const created = await fetch(`${baseUrl}/api/exhibitions/${firstExhibitionId}/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: "General", price: 0, quantity: 1000 }),
  }).then((r) => r.json());
  const legacyTicketTypeId = created.ticket.id as string;
  const eventType = await prisma.eventTicketType.findFirstOrThrow({ where: { legacyTicketTypeId }, include: { event: { select: { startDate: true } } } });

  // Two older bookings (converted into ticket orders, as they are today)...
  const buyerUserId = await bulkBuyer("usage");
  for (let i = 0; i < 2; i++) {
    const payment = await prisma.payment.create({
      data: { amount: 0, currency: "INR", provider: "free", status: "paid", baseAmount: 0, organizerAmount: 0, pricingVersionId: "pv-legacy-unversioned" },
    });
    await prisma.ticketBooking.create({
      data: {
        exhibitionId: firstExhibitionId, ticketTypeId: legacyTicketTypeId, buyerUserId, attendeeName: `Usage ${i}`, attendeeEmail: `usage-${ts}-${i}@example.com`,
        quantity: 1, unitPrice: 0, amountPaid: 0, paymentStatus: "paid", paymentId: payment.id,
      },
    });
  }
  await convertExhibitionBookings(firstExhibitionId);
  assert.equal(await prisma.ticketBooking.count({ where: { exhibitionId: firstExhibitionId } }), 0, "no older booking is left to count");
  // ...and one hold through the Event checkout.
  const email = `usage-hold-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `usage:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: "Usage Hold", userType: "visitor", acceptedTerms: true }),
  }).then((r) => r.json());
  visitorUserIds.push(signup.user.id);
  const hold = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${signup.token}` },
    body: JSON.stringify({ eventTicketTypeId: eventType.id, attendeeName: "Usage Hold", attendeeEmail: email, quantity: 1, visitDate: eventType.event.startDate!.toISOString().slice(0, 10) }),
  });
  assert.equal(hold.status, 201, await hold.text());

  assert.equal(await countVisitorUsage(prisma, organizerId), 3, "two converted orders and one hold");

  const summary = await getOrganizerEntitlement(organizerId);
  assert.equal(summary.usage.find((u) => u.resource === "visitor")!.currentUsage, 3, "the plan screen shows the enforced number");

  const organizer = await prisma.organizer.findUniqueOrThrow({ where: { id: organizerId } });
  const adminToken = await login("platform.admin@eventpass.test");
  const res = await fetch(`${baseUrl}/api/platform/subscriptions?search=${encodeURIComponent(organizer.name)}&page=1&limit=5`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  const row = body.subscriptions.find((s: { organizerId: string }) => s.organizerId === organizerId);
  assert.ok(row, "the organizer is listed");
  assert.equal(row.usage.find((u: { resource: string }) => u.resource === "visitor").currentUsage, 3, "the platform shows the same number");
});
