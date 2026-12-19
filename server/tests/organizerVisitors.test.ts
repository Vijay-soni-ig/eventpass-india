import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";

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
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("visitors cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

type VisitorsResponse = {
  events: { value: string; kind: string; name: string }[];
  counts: { all: number; checked_in: number; not_checked_in: number; cancelled: number };
  total: number;
  page: number;
  pageSize: number;
  visitors: { id: string; source: string; eventName: string; name: string | null; email: string | null; status: string; reference: string; ticketTypeName: string | null }[];
};

const getVisitors = async (token: string, query = "") => {
  const res = await fetch(`${baseUrl}/api/bookings/visitors${query}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: (await res.json()) as VisitorsResponse };
};

/** An organizer with a conference that sold new event tickets and an exhibition with older bookings, converted into
 *  Event ticket orders on the exhibition's linked event the way every older booking is. */
async function organizerWithVisitors(label: string, ticketCount = 3) {
  const organizer = await bootstrapOrganizer(baseUrl, `visitors-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizer.token}` },
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Visitors conf ${label} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-04-01", endDate: "2027-04-02" }),
  }).then((r) => r.json());
  assert.ok(created.event?.id, JSON.stringify(created));
  const event = { id: created.event.id as string };
  eventIds.push(event.id);
  const ticketType = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "Delegate", capacity: 500, maxPerOrder: 50, price: 500, status: "ACTIVE" } });
  const buyer = await prisma.user.create({ data: { email: `visitors-buyer-${label}-${ts}@example.com`, passwordHash: "unused", fullName: "Buyer", userType: "visitor" } });
  userIds.push(buyer.id);
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 500 * ticketCount, baseAmount: 500 * ticketCount, organizerAmount: 500 * ticketCount, currency: "INR", provider: "mock", status: "paid", pricingVersion: { connect: { id: pricingVersion.id } } } });
  const order = await prisma.eventTicketOrder.create({
    data: { eventId: event.id, userId: buyer.id, paymentId: payment.id, quantity: ticketCount, subtotal: 500 * ticketCount, totalAmount: 500 * ticketCount, currency: "INR", status: "PAID" },
  });
  const base = new Date("2026-12-01T10:00:00Z").getTime();
  await prisma.eventTicket.createMany({
    data: Array.from({ length: ticketCount }, (_, i) => ({
      eventId: event.id,
      eventTicketOrderId: order.id,
      eventTicketTypeId: ticketType.id,
      userId: buyer.id,
      attendeeName: i === 0 ? "=HYPERLINK(\"x\")" : `Delegate ${label} ${i}`,
      attendeeEmail: `delegate-${label}-${i}-${ts}@example.com`,
      ticketCode: `VIS-${label}-${i}-${ts}`,
      qrTokenHash: `vis-hash-${label}-${i}-${ts}`,
      status: i === 1 ? "USED" : i === 2 ? "REFUNDED" : "ACTIVE",
      checkedInAt: i === 1 ? new Date() : null,
      issuedAt: new Date(base + i * 1000),
    })),
  });

  const exhibitionId = organizer.firstExhibitionId;
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId }, select: { id: true } });
  await prisma.ticketBooking.createMany({
    data: [
      { exhibitionId, ticketTypeId: legacyType.id, buyerUserId: buyer.id, attendeeName: `Walk-in ${label}`, attendeeEmail: `walkin-${label}-${ts}@example.com`, paymentStatus: "paid", checkInStatus: true, checkInTime: new Date() },
      { exhibitionId, ticketTypeId: legacyType.id, buyerUserId: buyer.id, attendeeName: `Unpaid ${label}`, attendeeEmail: `unpaid-${label}-${ts}@example.com`, paymentStatus: "pending" },
    ],
  });
  const conversion = await convertLegacyTicketBookings({ exhibitionId });
  assert.equal(conversion.converted, 2, JSON.stringify(conversion.skipped));
  const converted = await prisma.eventTicketOrder.findMany({ where: { event: { exhibition: { id: exhibitionId } }, legacyTicketBookingId: { not: null } }, select: { id: true } });
  convertedOrderIds.push(...converted.map((o) => o.id));
  return { organizer, eventId: event.id, exhibitionId };
}

test("lists conference tickets and converted exhibition bookings together, with tile counts", async () => {
  const { organizer, eventId, exhibitionId } = await organizerWithVisitors("mix");
  const { status, body } = await getVisitors(organizer.token);
  assert.equal(status, 200, JSON.stringify(body));

  // 3 tickets + 1 paid converted booking; the unpaid one (an order awaiting payment, no ticket) is not a visitor.
  assert.deepEqual(body.counts, { all: 4, checked_in: 2, not_checked_in: 1, cancelled: 1 });
  assert.equal(body.total, 4);
  assert.equal(body.visitors.filter((v) => v.source === "ticket").length, 4);
  assert.ok(body.visitors.some((v) => v.source === "ticket" && v.name === "Walk-in mix" && v.status === "checked_in"));
  assert.ok(!body.visitors.some((v) => v.name === "Unpaid mix"));
  assert.ok(body.visitors.some((v) => v.ticketTypeName === "Delegate" && v.status === "refunded"));

  // The picker offers the conference and the exhibition.
  const values = body.events.map((e) => e.value);
  assert.ok(values.includes(`event:${eventId}`));
  assert.ok(values.includes(`exhibition:${exhibitionId}`));

  const onlyConference = await getVisitors(organizer.token, `?event=event:${eventId}`);
  assert.equal(onlyConference.body.counts.all, 3);
  const onlyExhibition = await getVisitors(organizer.token, `?event=exhibition:${exhibitionId}`);
  assert.deepEqual(onlyExhibition.body.visitors.map((v) => v.name), ["Walk-in mix"]);

  const checkedIn = await getVisitors(organizer.token, "?view=checked_in");
  assert.equal(checkedIn.body.total, 2);
  assert.ok(checkedIn.body.visitors.every((v) => v.status === "checked_in"));
  assert.equal(checkedIn.body.counts.all, 4, "tile counts ignore the selected tile");

  const cancelled = await getVisitors(organizer.token, "?view=cancelled");
  assert.deepEqual(cancelled.body.visitors.map((v) => v.status), ["refunded"]);

  const searched = await getVisitors(organizer.token, `?search=${encodeURIComponent(`VIS-mix-1-${ts}`)}`);
  assert.equal(searched.body.total, 1, "search matches the ticket code");
  const byEmail = await getVisitors(organizer.token, `?search=walkin-mix`);
  assert.equal(byEmail.body.total, 1, "search matches the email");
  const wildcard = await getVisitors(organizer.token, `?search=${encodeURIComponent("%")}`);
  assert.equal(wildcard.body.total, 0, "% is searched literally");
});

test("pages 25 at a time, newest first, and keeps the page in range", async () => {
  const { organizer, eventId } = await organizerWithVisitors("paging", 27);
  const first = await getVisitors(organizer.token, `?event=event:${eventId}`);
  assert.equal(first.body.pageSize, 25);
  assert.equal(first.body.visitors.length, 25);
  assert.equal(first.body.visitors[0].reference, `VIS-paging-26-${ts}`);
  const second = await getVisitors(organizer.token, `?event=event:${eventId}&page=2`);
  assert.equal(second.body.visitors.length, 2);
  const beyond = await getVisitors(organizer.token, `?event=event:${eventId}&page=9`);
  assert.equal(beyond.body.page, 2);
});

test("never shows another organizer's visitors", async () => {
  const mine = await bootstrapOrganizer(baseUrl, "visitors-mine", ts);
  organizerIds.push(mine.organizerId);
  const { eventId, exhibitionId } = await organizerWithVisitors("theirs");

  const all = await getVisitors(mine.token);
  assert.equal(all.body.total, 0);
  assert.ok(!all.body.events.some((e) => e.value === `event:${eventId}` || e.value === `exhibition:${exhibitionId}`));
  const pointed = await getVisitors(mine.token, `?event=event:${eventId}`);
  assert.equal(pointed.body.total, 0);
  const pointedExhibition = await getVisitors(mine.token, `?event=exhibition:${exhibitionId}`);
  assert.equal(pointedExhibition.body.total, 0, "their converted exhibition tickets stay theirs");
  const exported = await fetch(`${baseUrl}/api/bookings/visitors/export?event=event:${eventId}`, { headers: { Authorization: `Bearer ${mine.token}` } });
  assert.equal(exported.status, 200);
  assert.equal((await exported.text()).trim().split("\n").length, 1, "only the header row");
});

test("exports the filtered list as a safe CSV", async () => {
  const { organizer, eventId } = await organizerWithVisitors("export");
  const res = await fetch(`${baseUrl}/api/bookings/visitors/export?event=event:${eventId}&view=not_checked_in`, { headers: { Authorization: `Bearer ${organizer.token}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-disposition") ?? "", /visitors-\d{4}-\d{2}-\d{2}\.csv/);
  const lines = (await res.text()).replace(new RegExp("^" + String.fromCharCode(0xfeff)), "").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^"Name","Email","Phone","Event"/);
  assert.ok(lines[1].startsWith("\"'=HYPERLINK"), `formula is neutralised: ${lines[1]}`);
  assert.ok(lines[1].includes("Not checked in"));
});

test("rejects a bad event filter and needs sign-in", async () => {
  const { organizer } = await organizerWithVisitors("bad");
  const bad = await getVisitors(organizer.token, "?event=nonsense");
  assert.equal(bad.status, 400);
  const view = await getVisitors(organizer.token, "?view=everything");
  assert.equal(view.status, 400);
  const anonymous = await fetch(`${baseUrl}/api/bookings/visitors`);
  assert.equal(anonymous.status, 401);
});

test("tickets an exhibition sold through the event checkout show under that exhibition", async () => {
  const { organizer, exhibitionId } = await organizerWithVisitors("linked");
  const linkedEventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).eventId;
  assert.ok(linkedEventId, "the exhibition has a linked event");
  eventIds.push(linkedEventId);
  const ticketType = await prisma.eventTicketType.create({ data: { eventId: linkedEventId, name: "Expo Pass", capacity: 50, maxPerOrder: 5, price: 200, status: "ACTIVE" } });
  const buyer = await prisma.user.findFirstOrThrow({ where: { email: `visitors-buyer-linked-${ts}@example.com` } });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 200, baseAmount: 200, organizerAmount: 200, currency: "INR", provider: "mock", status: "paid", pricingVersion: { connect: { id: pricingVersion.id } } } });
  const order = await prisma.eventTicketOrder.create({ data: { eventId: linkedEventId, userId: buyer.id, paymentId: payment.id, quantity: 1, subtotal: 200, totalAmount: 200, currency: "INR", status: "PAID" } });
  await prisma.eventTicket.create({
    data: { eventId: linkedEventId, eventTicketOrderId: order.id, eventTicketTypeId: ticketType.id, userId: buyer.id, attendeeName: "Expo Guest", attendeeEmail: `expo-guest-${ts}@example.com`, ticketCode: `VIS-expo-${ts}`, qrTokenHash: `vis-hash-expo-${ts}` },
  });

  const { body } = await getVisitors(organizer.token, `?event=exhibition:${exhibitionId}`);
  assert.deepEqual(body.visitors.map((v) => v.name).sort(), ["Expo Guest", "Walk-in linked"]);
  const expo = body.visitors.find((v) => v.name === "Expo Guest");
  assert.equal(expo?.source, "ticket");
  const exhibitionName = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).name;
  assert.equal(expo?.eventName, exhibitionName);
});
