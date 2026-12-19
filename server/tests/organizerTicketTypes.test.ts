import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { saleStatus } from "../src/lib/organizerTicketTypes";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
const convertedOrderIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(convertedOrderIds);
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { paymentId: true } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.organizerMembership.deleteMany({ where: { userId: { in: userIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("ticket types cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

type Row = {
  key: string;
  kind: string;
  name: string;
  eventName: string;
  capacity: number;
  sold: number;
  held: number;
  remaining: number;
  revenue: number | null;
  status: string;
  managePath: string;
};
type Response = { events: { value: string }[]; ticketTypes: Row[]; showRevenue: boolean };

const getTypes = async (token: string) => {
  const res = await fetch(`${baseUrl}/api/bookings/ticket-types`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: (await res.json()) as Response };
};

let pricingVersionId: string;
async function paidOrder(input: {
  eventId: string;
  userId: string;
  lines: { typeId: string; quantity: number; unitPrice: number }[];
  total: number;
  refunded?: number;
}) {
  pricingVersionId ??= (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id;
  const subtotal = input.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  const payment = await prisma.payment.create({
    data: {
      amount: input.total, baseAmount: subtotal, organizerAmount: input.total, currency: "INR", provider: "mock",
      status: input.refunded ? "partially_refunded" : "paid", refundedAmount: input.refunded ?? 0, pricingVersionId,
    },
  });
  const order = await prisma.eventTicketOrder.create({
    data: {
      eventId: input.eventId, userId: input.userId, paymentId: payment.id, currency: "INR", status: "PAID",
      quantity: input.lines.reduce((sum, line) => sum + line.quantity, 0), subtotal, totalAmount: input.total,
    },
  });
  for (const line of input.lines) {
    await prisma.eventTicketReservation.create({
      data: {
        eventId: input.eventId, eventTicketTypeId: line.typeId, userId: input.userId, orderId: order.id,
        attendeeName: "Buyer", attendeeEmail: `buyer-${ts}@example.com`, quantity: line.quantity, unitPrice: line.unitPrice,
        currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000),
      },
    });
  }
}

test("lists conference and exhibition ticket types with sold, held and revenue", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "ticket-types-owner", ts);
  organizerIds.push(owner.organizerId);
  const buyer = await prisma.user.create({ data: { email: `ticket-types-buyer-${ts}@example.com`, passwordHash: "unused", fullName: "Buyer", userType: "visitor" } });
  userIds.push(buyer.id);

  // A conference with two types; one order mixes them, with a promo discount.
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${owner.token}` },
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Types conf ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall", city: "Pune", startDate: "2027-05-01", endDate: "2027-05-02" }),
  }).then((r) => r.json());
  const eventId = created.event.id as string;
  eventIds.push(eventId);
  const delegate = await prisma.eventTicketType.create({ data: { eventId, name: "Delegate", capacity: 10, maxPerOrder: 5, price: 1000, status: "ACTIVE" } });
  const student = await prisma.eventTicketType.create({ data: { eventId, name: "Student", capacity: 3, maxPerOrder: 5, price: 500, status: "ACTIVE" } });
  const hidden = await prisma.eventTicketType.create({ data: { eventId, name: "Staff", capacity: 5, maxPerOrder: 5, price: 0, status: "INACTIVE" } });
  // Subtotal 3000 (2×1000 + 2×500), paid 2400 after a 20% code, 600 of it refunded later.
  await paidOrder({ eventId, userId: buyer.id, lines: [{ typeId: delegate.id, quantity: 2, unitPrice: 1000 }, { typeId: student.id, quantity: 2, unitPrice: 500 }], total: 2400, refunded: 600 });
  // Someone is holding the last Student ticket in an unpaid cart.
  await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: student.id, userId: buyer.id, attendeeName: "Cart", attendeeEmail: `cart-${ts}@example.com`, quantity: 1, unitPrice: 500, currency: "INR", status: "ACTIVE", expiresAt: new Date(Date.now() + 600_000) },
  });

  // The exhibition's own type: one older booking (converted to a ticket order, as it is today) plus one order on its mirror.
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId } });
  await prisma.ticketType.update({ where: { id: legacyType.id }, data: { quantity: 100, price: 200 } });
  const mirror = await prisma.eventTicketType.update({ where: { legacyTicketTypeId: legacyType.id }, data: { capacity: 100, price: 200, status: "ACTIVE" } });
  eventIds.push(mirror.eventId);
  await prisma.ticketBooking.create({ data: { exhibitionId: owner.firstExhibitionId, ticketTypeId: legacyType.id, buyerUserId: buyer.id, quantity: 2, unitPrice: 200, amountPaid: 400, paymentStatus: "paid" } });
  await prisma.ticketBooking.create({ data: { exhibitionId: owner.firstExhibitionId, ticketTypeId: legacyType.id, buyerUserId: buyer.id, quantity: 1, unitPrice: 200, amountPaid: 0, paymentStatus: "pending" } });
  const report = await convertLegacyTicketBookings({ exhibitionId: owner.firstExhibitionId });
  assert.equal(report.converted, 2, JSON.stringify(report));
  convertedOrderIds.push(...(await prisma.eventTicketOrder.findMany({ where: { eventId: mirror.eventId, legacyTicketBookingId: { not: null } }, select: { id: true } })).map((o) => o.id));
  await paidOrder({ eventId: mirror.eventId, userId: buyer.id, lines: [{ typeId: mirror.id, quantity: 3, unitPrice: 200 }], total: 600 });

  const { status, body } = await getTypes(owner.token);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.showRevenue, true);
  const byKey = new Map(body.ticketTypes.map((row) => [row.key, row]));

  const d = byKey.get(`event:${delegate.id}`)!;
  assert.equal(d.sold, 2);
  assert.equal(d.revenue, 1200, "2000/3000 of (2400 paid − 600 refunded)");
  assert.equal(d.status, "on_sale");
  assert.equal(d.managePath, `/organizer/events/${eventId}/tickets`);

  const s = byKey.get(`event:${student.id}`)!;
  assert.equal(s.sold, 2);
  assert.equal(s.held, 1);
  assert.equal(s.remaining, 0);
  assert.equal(s.revenue, 600);
  assert.equal(s.status, "sold_out");

  assert.equal(byKey.get(`event:${hidden.id}`)?.status, "off");

  const x = byKey.get(`exhibition:${legacyType.id}`)!;
  assert.equal(x.sold, 5, "2 converted older + 3 through the checkout; the unpaid one does not count");
  assert.equal(x.revenue, 1000);
  assert.equal(x.managePath, `/organizer/exhibitions/${owner.firstExhibitionId}/tickets`);
  assert.ok(!body.ticketTypes.some((row) => row.key === `event:${mirror.id}`), "the exhibition's mirror type is not listed twice");

  assert.ok(body.events.some((e) => e.value === `event:${eventId}`));
  assert.ok(body.events.some((e) => e.value === `exhibition:${owner.firstExhibitionId}`));

  // Another organizer sees none of it.
  const other = await bootstrapOrganizer(baseUrl, "ticket-types-other", ts);
  organizerIds.push(other.organizerId);
  const theirs = await getTypes(other.token);
  assert.ok(!theirs.body.ticketTypes.some((row) => row.key === `event:${delegate.id}` || row.key === `exhibition:${legacyType.id}`));

  // A team member without payment access sees counts but no money.
  await prisma.organizerMembership.create({ data: { organizerId: owner.organizerId, userId: other.userId, role: "operations", status: "active" } });
  userIds.push(other.userId);
  const member = await getTypes(other.token);
  const memberRow = member.body.ticketTypes.find((row) => row.key === `event:${delegate.id}`);
  assert.equal(memberRow?.sold, 2);
  assert.equal(memberRow?.revenue, null);
});

test("needs sign-in", async () => {
  const res = await fetch(`${baseUrl}/api/bookings/ticket-types`);
  assert.equal(res.status, 401);
});

test("sale status: off, ended, sold out, scheduled, on sale", () => {
  const now = new Date("2027-01-10T00:00:00Z");
  const base = { off: false, closed: false, capacity: 10, sold: 0, held: 0, saleStartsAt: null, saleEndsAt: null, now };
  assert.equal(saleStatus({ ...base, off: true }), "off");
  assert.equal(saleStatus({ ...base, closed: true }), "ended");
  assert.equal(saleStatus({ ...base, saleEndsAt: new Date("2027-01-01") }), "ended");
  assert.equal(saleStatus({ ...base, sold: 8, held: 2 }), "sold_out");
  assert.equal(saleStatus({ ...base, saleStartsAt: new Date("2027-02-01") }), "scheduled");
  assert.equal(saleStatus(base), "on_sale");
});
