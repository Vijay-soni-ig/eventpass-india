import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers, createExhibition, setSubscription } from "./helpers/entitlementFixtures";
import { missingBeforeLive } from "../src/lib/organizerExhibitionList";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true } });
    await deleteExhibitionTicketOrders(orders.map((o) => o.id));
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.organizerMembership.deleteMany({ where: { userId: { in: userIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("exhibition list cleanup failed", error);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

type Row = {
  id: string;
  name: string;
  status: string;
  archived: boolean;
  ticketsSold: number;
  revenue: number | null;
  stalls: { total: number; booked: number; reserved: number };
  exhibitors: { confirmed: number; toReview: number };
  missing: string[];
};
type ListResponse = { exhibitions: Row[]; total: number; counts: Record<string, number>; showRevenue: boolean };

const list = async (token: string, query = "") => {
  const res = await fetch(`${baseUrl}/api/exhibitions/overview${query}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: (await res.json()) as ListResponse };
};
const post = (token: string, path: string) =>
  fetch(`${baseUrl}/api/exhibitions/${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });

let pricingVersionId: string;
async function payment(amount: number, refunded = 0) {
  pricingVersionId ??= (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id;
  return prisma.payment.create({
    data: {
      amount, baseAmount: amount, organizerAmount: amount, currency: "INR", provider: "mock",
      status: refunded ? "partially_refunded" : "paid", refundedAmount: refunded, pricingVersionId,
    },
  });
}

test("lists each exhibition with tickets from converted older bookings and the event checkout, stalls, exhibitors and net revenue", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "exhibition-list-owner", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "growth-annual", "active");
  const exhibitionId = owner.firstExhibitionId;
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } });
  eventIds.push(exhibition.eventId!);
  const buyer = await prisma.user.create({ data: { email: `exhibition-list-buyer-${ts}@example.com`, passwordHash: "unused", fullName: "Buyer", userType: "visitor" } });
  userIds.push(buyer.id);

  // Older checkout, converted into Event ticket orders: 2 paid tickets for 400; an unpaid booking does not count.
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId } });
  const legacyPayment = await payment(400);
  await prisma.ticketBooking.create({ data: { exhibitionId, ticketTypeId: legacyType.id, buyerUserId: buyer.id, quantity: 2, unitPrice: 200, amountPaid: 400, paymentStatus: "paid", paymentId: legacyPayment.id } });
  await prisma.ticketBooking.create({ data: { exhibitionId, ticketTypeId: legacyType.id, buyerUserId: buyer.id, quantity: 1, amountPaid: 0, paymentStatus: "pending" } });
  const conversion = await convertLegacyTicketBookings({ exhibitionId });
  assert.equal(conversion.converted, 2, JSON.stringify(conversion.skipped));

  // Linked event checkout: 3 tickets for 600, 200 of it refunded.
  const mirror = await prisma.eventTicketType.findUniqueOrThrow({ where: { legacyTicketTypeId: legacyType.id } });
  const orderPayment = await payment(600, 200);
  const order = await prisma.eventTicketOrder.create({
    data: { eventId: mirror.eventId, userId: buyer.id, paymentId: orderPayment.id, currency: "INR", status: "PAID", quantity: 3, subtotal: 600, totalAmount: 600 },
  });
  await prisma.eventTicketReservation.create({
    data: {
      eventId: mirror.eventId, eventTicketTypeId: mirror.id, userId: buyer.id, orderId: order.id, attendeeName: "Buyer",
      attendeeEmail: `exhibition-list-buyer-${ts}@example.com`, quantity: 3, unitPrice: 200, currency: "INR", status: "CONVERTED",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });

  // Stalls: one booked and paid 5000, one reserved, one free.
  const [booked] = await Promise.all([
    prisma.stall.create({ data: { exhibitionId, code: `L-${ts}-1`, price: 5000, status: "sold" } }),
    prisma.stall.create({ data: { exhibitionId, code: `L-${ts}-2`, price: 5000, status: "reserved" } }),
    prisma.stall.create({ data: { exhibitionId, code: `L-${ts}-3`, price: 5000, status: "available" } }),
  ]);
  const stallPayment = await payment(5000);
  await prisma.stallBooking.create({ data: { exhibitionId, stallId: booked.id, amountPaid: 5000, paymentStatus: "paid", paymentId: stallPayment.id } });

  // One exhibitor waiting for review.
  await applyAsExhibitor(baseUrl, exhibitionId, "exhibition-list-applicant", ts);

  // A bare draft that still needs its dates and place.
  const draft = await createExhibition(baseUrl, owner.token, `List draft ${ts}`, { status: "draft", venue: "", city: "", startDate: undefined, endDate: undefined });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  eventIds.push(draft.body.exhibition.eventId);

  const { status, body } = await list(owner.token);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.showRevenue, true);
  assert.equal(body.counts.all, 2);
  assert.equal(body.counts.live, 1);
  assert.equal(body.counts.draft, 1);
  assert.equal(body.counts.archived, 0);

  const live = body.exhibitions.find((row) => row.id === exhibitionId)!;
  assert.equal(live.ticketsSold, 5, "2 converted older + 3 through the event checkout");
  assert.equal(live.revenue, 5800, "400 + (600 − 200 refunded) + 5000 for the stall");
  assert.deepEqual(live.stalls, { total: 3, booked: 1, reserved: 1 });
  assert.deepEqual(live.exhibitors, { confirmed: 0, toReview: 1 });
  assert.deepEqual(live.missing, []);

  const draftRow = body.exhibitions.find((row) => row.id === draft.body.exhibition.id)!;
  assert.deepEqual(draftRow.missing, ["start date", "end date", "venue", "city"]);
  assert.equal(draftRow.ticketsSold, 0);
  assert.equal(draftRow.revenue, 0);

  // Filters, search and paging.
  const drafts = await list(owner.token, "?view=draft");
  assert.deepEqual(drafts.body.exhibitions.map((row) => row.id), [draft.body.exhibition.id]);
  const searched = await list(owner.token, `?search=${encodeURIComponent(`list draft ${ts}`)}`);
  assert.deepEqual(searched.body.exhibitions.map((row) => row.id), [draft.body.exhibition.id]);
  const paged = await list(owner.token, "?sort=name_asc&limit=1&page=2");
  assert.equal(paged.body.total, 2);
  assert.equal(paged.body.exhibitions.length, 1);
  assert.equal((await list(owner.token, "?view=nope")).status, 400);

  // Another organizer sees none of it.
  const other = await bootstrapOrganizer(baseUrl, "exhibition-list-other", ts);
  organizerIds.push(other.organizerId);
  const theirs = await list(other.token);
  assert.ok(!theirs.body.exhibitions.some((row) => row.id === exhibitionId));

  // A team member without payment access sees the counts but no money.
  await prisma.organizerMembership.create({ data: { organizerId: owner.organizerId, userId: other.userId, role: "operations", status: "active" } });
  userIds.push(other.userId);
  const member = await list(other.token);
  const memberRow = member.body.exhibitions.find((row) => row.id === exhibitionId);
  assert.equal(memberRow?.ticketsSold, 5);
  assert.equal(memberRow?.revenue, null);
});

test("an exhibition with sales is archived, not deleted, and can be restored", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "exhibition-archive-owner", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "growth-annual", "active");
  const exhibitionId = owner.firstExhibitionId;
  const { eventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } });
  eventIds.push(eventId!);
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId } });
  const booking = await prisma.ticketBooking.create({ data: { exhibitionId, ticketTypeId: legacyType.id, buyerUserId: owner.userId, quantity: 1, unitPrice: 100, amountPaid: 100, paymentStatus: "paid" } });
  await convertLegacyTicketBookings({ bookingId: booking.id });
  const order = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { legacyTicketBookingId: booking.id } });

  // While people still hold tickets for it, it can be neither deleted nor put away.
  const tooSoon = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}`, { method: "DELETE", headers: { Authorization: `Bearer ${owner.token}` } });
  assert.equal(tooSoon.status, 409);
  assert.equal((await tooSoon.json()).canArchive, false);
  assert.equal((await post(owner.token, `${exhibitionId}/archive`)).status, 409);

  // Once it is over, the sales are kept and it can be archived.
  await prisma.event.update({ where: { id: eventId! }, data: { startDate: new Date("2020-01-01"), endDate: new Date("2020-01-02") } });
  const refused = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}`, { method: "DELETE", headers: { Authorization: `Bearer ${owner.token}` } });
  assert.equal(refused.status, 409);
  const reason = await refused.json();
  assert.deepEqual(reason.blockers, ["ticket orders"]);
  assert.equal(reason.canArchive, true);
  assert.equal(await prisma.eventTicketOrder.count({ where: { id: order.id } }), 1, "the order is still there");

  assert.equal((await post(owner.token, `${exhibitionId}/archive`)).status, 204);
  const afterArchive = await list(owner.token);
  assert.ok(!afterArchive.body.exhibitions.some((row) => row.id === exhibitionId));
  assert.equal(afterArchive.body.counts.archived, 1);
  const archived = await list(owner.token, "?view=archived");
  assert.equal(archived.body.exhibitions[0]?.id, exhibitionId);
  assert.equal(archived.body.exhibitions[0]?.archived, true);
  const hidden = await fetch(`${baseUrl}/api/public/exhibitions/${exhibitionId}`);
  assert.equal(hidden.status, 404, "visitors no longer see it");

  assert.equal((await post(owner.token, `${exhibitionId}/restore`)).status, 204);
  const restored = await list(owner.token);
  assert.ok(restored.body.exhibitions.some((row) => row.id === exhibitionId));
  assert.equal((await post(owner.token, `${exhibitionId}/restore`)).status, 404, "only an archived exhibition can be restored");
});

test("an exhibition with nothing sold is deleted, and its event goes with it", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "exhibition-delete-owner", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "growth-annual", "active");
  const draft = await createExhibition(baseUrl, owner.token, `Delete me ${ts}`, { status: "draft" });
  assert.equal(draft.status, 201, JSON.stringify(draft.body));
  const { id, eventId } = draft.body.exhibition as { id: string; eventId: string };
  eventIds.push(eventId);

  const res = await fetch(`${baseUrl}/api/exhibitions/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${owner.token}` } });
  assert.equal(res.status, 204);
  assert.equal(await prisma.exhibition.count({ where: { id } }), 0);
  const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  assert.ok(event.archivedAt, "the linked event does not stay behind on its own");
});

test("archive, restore and the list need the right access", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "exhibition-access-owner", ts);
  organizerIds.push(owner.organizerId);
  const stranger = await bootstrapOrganizer(baseUrl, "exhibition-access-stranger", ts);
  organizerIds.push(stranger.organizerId);
  assert.equal((await post(stranger.token, `${owner.firstExhibitionId}/archive`)).status, 404);
  assert.equal((await fetch(`${baseUrl}/api/exhibitions/overview`)).status, 401);
});

test("a draft needs a name, dates, venue and city before it can go live", () => {
  assert.deepEqual(missingBeforeLive({ name: "Expo", startDate: new Date(), endDate: new Date(), venue: "Hall", city: "Pune" }), []);
  assert.deepEqual(missingBeforeLive({ name: " ", startDate: null, endDate: null, venue: null, city: " " }), ["name", "start date", "end date", "venue", "city"]);
});
