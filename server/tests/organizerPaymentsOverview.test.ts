import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];
const convertedOrderIds: string[] = [];

/** Older exhibition bookings as they exist now: written in the old shape, then converted into ticket orders. */
async function convertExhibitionBookings(exhibitionId: string) {
  const report = await convertLegacyTicketBookings({ exhibitionId });
  assert.equal(report.skipped.length, 0, JSON.stringify(report.skipped));
  const orders = await prisma.eventTicketOrder.findMany({
    where: { legacyTicketBookingId: { not: null }, event: { exhibition: { is: { id: exhibitionId } } } },
    select: { id: true },
  });
  convertedOrderIds.push(...orders.map((o) => o.id));
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(convertedOrderIds);
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("payments overview cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

type Overview = {
  events: { value: string }[];
  counts: { all: number; paid: number; refunded: number; not_completed: number };
  totals: { received: number; refunded: number; net: number };
  total: number;
  page: number;
  pageSize: number;
  payments: { key: string; type: string; who: string; eventKey: string; what: string; amount: number | string; status: string; canRefund: boolean; allowPartialRefund: boolean }[];
};

const getOverview = async (token: string, query = "") => {
  const res = await fetch(`${baseUrl}/api/organizer/payments/overview${query}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: (await res.json()) as Overview };
};

async function newPayment(amount: number, status: "paid" | "pending" | "partially_refunded", refundedAmount = 0) {
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  return prisma.payment.create({
    data: { amount, baseAmount: amount, organizerAmount: amount, refundedAmount, currency: "INR", provider: "mock", status, pricingVersion: { connect: { id: pricingVersion.id } } },
  });
}

/** A conference order (one ticket used), two older exhibition bookings (converted to ticket orders) and a stall booking. */
async function organizerWithPayments(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `payov-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizer.token}` },
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Payov conf ${label} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-04-01", endDate: "2027-04-02" }),
  }).then((r) => r.json());
  assert.ok(created.event?.id, JSON.stringify(created));
  const eventId = created.event.id as string;
  eventIds.push(eventId);
  const ticketType = await prisma.eventTicketType.create({ data: { eventId, name: "Delegate", capacity: 500, maxPerOrder: 50, price: 500, status: "ACTIVE" } });
  const buyer = await prisma.user.create({ data: { email: `payov-buyer-${label}-${ts}@example.com`, passwordHash: "unused", fullName: "Buyer", userType: "visitor" } });
  userIds.push(buyer.id);

  const orderPayment = await newPayment(1000, "paid");
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, userId: buyer.id, paymentId: orderPayment.id, quantity: 2, subtotal: 1000, totalAmount: 1000, currency: "INR", status: "PAID", createdAt: new Date("2026-12-03T10:00:00Z") },
  });
  await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: ticketType.id, userId: buyer.id, attendeeName: `Asha ${label}`, attendeeEmail: `asha-${label}-${ts}@example.com`, quantity: 2, unitPrice: 500, status: "CONVERTED", expiresAt: new Date(), orderId: order.id },
  });
  await prisma.eventTicket.createMany({
    data: [0, 1].map((i) => ({
      eventId, eventTicketOrderId: order.id, eventTicketTypeId: ticketType.id, userId: buyer.id,
      attendeeName: `Asha ${label}`, attendeeEmail: `asha-${label}-${ts}@example.com`,
      ticketCode: `PAYOV-${label}-${i}-${ts}`, qrTokenHash: `payov-${label}-${i}-${ts}`,
      status: i === 0 ? "USED" : "ACTIVE", checkedInAt: i === 0 ? new Date() : null,
    })),
  });

  const exhibitionId = organizer.firstExhibitionId;
  const exhibitionTicketType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId }, select: { id: true } });
  const bookingPayment = await newPayment(300, "partially_refunded", 100);
  await prisma.ticketBooking.createMany({
    data: [
      { exhibitionId, ticketTypeId: exhibitionTicketType.id, buyerUserId: buyer.id, attendeeName: `Walk-in ${label}`, attendeeEmail: `walkin-${label}-${ts}@example.com`, unitPrice: 300, amountPaid: 300, paymentStatus: "partially_refunded", paymentId: bookingPayment.id, createdAt: new Date("2026-12-02T10:00:00Z") },
      { exhibitionId, ticketTypeId: exhibitionTicketType.id, buyerUserId: buyer.id, attendeeName: `Unpaid ${label}`, attendeeEmail: `unpaid-${label}-${ts}@example.com`, amountPaid: 0, paymentStatus: "pending", createdAt: new Date("2026-12-01T10:00:00Z") },
    ],
  });
  await convertExhibitionBookings(exhibitionId);

  const stall = await createStall(baseUrl, organizer.token, exhibitionId, 4000);
  assert.equal(stall.status, 201, JSON.stringify(stall.body));
  const stallPayment = await newPayment(4000, "paid");
  await prisma.stallBooking.create({
    data: { stallId: stall.body.stall?.id ?? stall.body.id, exhibitionId, amountPaid: 4000, paymentStatus: "paid", paymentId: stallPayment.id, createdAt: new Date("2026-12-04T10:00:00Z") },
  });
  return { organizer, eventId, exhibitionId, buyerId: buyer.id, ticketTypeId: exhibitionTicketType.id };
}

test("lists ticket orders, older bookings and stalls together, newest first, with counts and money", async () => {
  const { organizer, eventId, exhibitionId } = await organizerWithPayments("mix");
  const { status, body } = await getOverview(organizer.token);
  assert.equal(status, 200, JSON.stringify(body));

  assert.deepEqual(body.counts, { all: 4, paid: 2, refunded: 1, not_completed: 1 });
  assert.deepEqual(body.totals, { received: 5300, refunded: 100, net: 5200 });
  assert.equal(body.total, 4);
  // The older exhibition bookings are ticket orders now, listed under their exhibition.
  assert.deepEqual(body.payments.map((p) => p.type), ["stall", "order", "order", "order"]);
  const walkIn = body.payments.find((p) => p.who === "Walk-in mix")!;
  assert.equal(walkIn.eventKey, `exhibition:${exhibitionId}`);
  assert.equal(walkIn.status, "partially_refunded");
  assert.equal(Number(walkIn.amount), 300);
  assert.equal(walkIn.canRefund, true);
  assert.equal(walkIn.allowPartialRefund, false, "an order is refunded whole tickets at a time");
  assert.equal(body.payments.find((p) => p.who === "Unpaid mix")!.status, "pending");

  const order = body.payments.find((p) => p.eventKey === `event:${eventId}`)!;
  assert.equal(order.who, "Asha mix");
  assert.equal(order.what, "Delegate × 2");
  assert.equal(order.eventKey, `event:${eventId}`);
  assert.equal(order.canRefund, false, "a ticket in it was used at the gate");
  assert.equal(order.allowPartialRefund, false);
  assert.ok(body.payments.find((p) => p.type === "stall")!.what.startsWith("Stall"));

  const values = body.events.map((e) => e.value);
  assert.ok(values.includes(`event:${eventId}`) && values.includes(`exhibition:${exhibitionId}`));

  // Event scope changes the tiles and money; search and the tile only change the list.
  const exhibitionOnly = await getOverview(organizer.token, `?event=exhibition:${exhibitionId}`);
  assert.deepEqual(exhibitionOnly.body.counts, { all: 3, paid: 1, refunded: 1, not_completed: 1 });
  assert.deepEqual(exhibitionOnly.body.totals, { received: 4300, refunded: 100, net: 4200 });

  const refunded = await getOverview(organizer.token, "?view=refunded");
  assert.deepEqual(refunded.body.payments.map((p) => p.who), ["Walk-in mix"]);
  assert.equal(refunded.body.counts.all, 4);

  const searched = await getOverview(organizer.token, "?search=asha");
  assert.deepEqual(searched.body.payments.map((p) => p.who), ["Asha mix"]);
  const wildcard = await getOverview(organizer.token, "?search=%25");
  assert.equal(wildcard.body.total, 0, "a % in the search is matched literally");
});

test("pages on the server and clamps a page past the end", async () => {
  const { organizer, exhibitionId, buyerId, ticketTypeId } = await organizerWithPayments("paging");
  await prisma.ticketBooking.createMany({
    data: Array.from({ length: 26 }, (_, i) => ({ exhibitionId, ticketTypeId, buyerUserId: buyerId, attendeeName: `Extra ${i}`, attendeeEmail: `extra-${i}-${ts}@example.com`, paymentStatus: "pending" as const, createdAt: new Date(Date.UTC(2026, 10, 1, 0, i)) })),
  });
  await convertExhibitionBookings(exhibitionId);
  const first = await getOverview(organizer.token);
  assert.equal(first.body.total, 30);
  assert.equal(first.body.pageSize, 25);
  assert.equal(first.body.payments.length, 25);
  const second = await getOverview(organizer.token, "?page=2");
  assert.equal(second.body.payments.length, 5);
  const keys = new Set([...first.body.payments, ...second.body.payments].map((p) => p.key));
  assert.equal(keys.size, 30, "no row repeats across pages");
  const beyond = await getOverview(organizer.token, "?page=99");
  assert.equal(beyond.body.page, 2);
});

test("exports the filtered list as CSV and keeps formulas inert", async () => {
  const { organizer } = await organizerWithPayments("csv");
  await prisma.eventTicketReservation.updateMany({ where: { attendeeName: "Walk-in csv" }, data: { attendeeName: "=HYPERLINK(\"x\")" } });
  const res = await fetch(`${baseUrl}/api/organizer/payments/overview/export?view=refunded`, { headers: { Authorization: `Bearer ${organizer.token}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/csv/);
  const csv = await res.text();
  const lines = csv.replace(/^\uFEFF/, "").trim().split("\n");
  assert.equal(lines.length, 2, csv);
  assert.ok(lines[1].includes(`"'=HYPERLINK(""x"")"`), lines[1]);
  assert.ok(lines[1].includes("Part refunded"));
});

test("an organizer never sees another organizer's payments, and bad filters are refused", async () => {
  const a = await organizerWithPayments("tenant-a");
  const b = await organizerWithPayments("tenant-b");
  const scoped = await getOverview(a.organizer.token, `?event=exhibition:${b.exhibitionId}`);
  assert.equal(scoped.status, 200);
  assert.equal(scoped.body.total, 0);
  const all = await getOverview(a.organizer.token, "?search=tenant-b");
  assert.equal(all.body.total, 0);

  assert.equal((await getOverview(a.organizer.token, "?event=drop table")).status, 400);
  assert.equal((await getOverview(a.organizer.token, "?view=everything")).status, 400);

  const visitor = await fetch(`${baseUrl}/api/organizer/payments/overview`);
  assert.equal(visitor.status, 401);
});

test("a free order shows its short order number, not the internal free_ marker", async () => {
  const { organizer, eventId, buyerId } = await organizerWithPayments("free");
  const payment = await newPayment(0, "paid");
  await prisma.payment.update({ where: { id: payment.id }, data: { providerPaymentId: `free_${payment.id}` } });
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, userId: buyerId, paymentId: payment.id, quantity: 1, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID", createdAt: new Date("2026-12-05T10:00:00Z") },
  });
  const { body } = await getOverview(organizer.token);
  const row = body.payments.find((p) => p.key === `order-${order.id}`) as (Overview["payments"][number] & { reference: string }) | undefined;
  assert.ok(row, JSON.stringify(body.payments));
  assert.equal(row.reference, order.id.slice(0, 8).toUpperCase());
  assert.equal(Number(row.amount), 0);

  const byNumber = await getOverview(organizer.token, `?search=${order.id.slice(0, 8)}`);
  assert.deepEqual(byNumber.body.payments.map((p) => p.key), [`order-${order.id}`], "the shown number is searchable");
});
