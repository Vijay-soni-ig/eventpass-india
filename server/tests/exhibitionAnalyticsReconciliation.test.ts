import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { getExhibitionAnalytics, getOrganizerDashboard } from "../src/lib/analyticsService";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";
import { convertLegacyLeads } from "../src/lib/legacyLeadConversion";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const visitorUserIds: string[] = [];
const linkedEventTicketTypeIds: string[] = [];
const linkedEventReservationIds: string[] = [];
const linkedEventOrderIds: string[] = [];
const linkedEventPaymentIds: string[] = [];
const linkedEventTicketIds: string[] = [];
const linkedEventCheckInIds: string[] = [];
const convertedOrderIds: string[] = [];
const convertedLeadIds: string[] = [];

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const dayMs = 24 * 60 * 60 * 1000;
const analyticsDateA = new Date(ts - 3 * dayMs);
analyticsDateA.setUTCHours(10, 0, 0, 0);
const analyticsDateB = new Date(ts - 2 * dayMs);
analyticsDateB.setUTCHours(12, 0, 0, 0);
const checkInDateA = new Date(analyticsDateA);
checkInDateA.setUTCHours(11, 0, 0, 0);
const checkInDateB = new Date(analyticsDateB);
checkInDateB.setUTCHours(17, 15, 0, 0);

function groupCountsByDate(dates: Date[]) {
  const counts = new Map<string, number>();
  for (const date of dates) {
    const key = date.toISOString().slice(0, 10);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count }));
}

/** Hours are shown as on the clock at the gate, India time. */
const INDIA_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function groupCountsByHour(hours: number[]) {
  const counts = new Map<number, number>();
  for (const hour of hours) counts.set(hour, (counts.get(hour) ?? 0) + 1);
  return [...counts.entries()].sort(([a], [b]) => a - b).map(([hour, count]) => ({ hour, count }));
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.legacyLeadArchive.deleteMany({ where: { eventLeadId: { in: convertedLeadIds } } });
    await deleteExhibitionTicketOrders(convertedOrderIds);
    await prisma.eventTicketCheckIn.deleteMany({ where: { id: { in: linkedEventCheckInIds } } });
    await prisma.eventTicket.deleteMany({ where: { id: { in: linkedEventTicketIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: linkedEventOrderIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { id: { in: linkedEventReservationIds } } });
    await prisma.eventTicketType.deleteMany({ where: { id: { in: linkedEventTicketTypeIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: linkedEventPaymentIds } } });
    await prisma.user.deleteMany({ where: { id: { in: visitorUserIds } } });
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("Exhibition analytics reconciles visitors, check-ins, tickets, stalls, exhibitors, leads, and revenue to source rows", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "exhibition-analytics-reconciliation", ts);
  organizerIds.push(organizer.organizerId);
  const exhibitionId = organizer.firstExhibitionId;

  const ticketType = await prisma.ticketType.create({
    data: {
      exhibitionId,
      name: `Analytics reconciliation pass ${ts}`,
      price: 200,
      quantity: 20,
    },
  });

  const bookings = await prisma.ticketBooking.createMany({
    data: [
      {
        exhibitionId,
        ticketTypeId: ticketType.id,
        attendeeName: "Reconciliation Visitor A",
        attendeeEmail: `analytics-reconcile-a-${ts}@example.com`,
        buyerUserId: organizer.userId,
        quantity: 2,
        unitPrice: 200,
        amountPaid: 400,
        paymentStatus: "paid",
        checkInStatus: true,
        checkInTime: checkInDateA,
        createdAt: analyticsDateA,
      },
      {
        exhibitionId,
        ticketTypeId: ticketType.id,
        attendeeName: "Reconciliation Visitor B",
        attendeeEmail: `analytics-reconcile-b-${ts}@example.com`,
        buyerUserId: organizer.userId,
        quantity: 1,
        unitPrice: 200,
        amountPaid: 200,
        paymentStatus: "paid",
        checkInStatus: true,
        checkInTime: checkInDateB,
        createdAt: analyticsDateB,
      },
    ],
  });
  assert.equal(bookings.count, 2);

  const paidBookings = await prisma.ticketBooking.findMany({
    where: { exhibitionId, paymentStatus: "paid" },
    select: { id: true, quantity: true, amountPaid: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  assert.equal(paidBookings.length, 2);
  await prisma.checkIn.create({
    data: { ticketBookingId: paidBookings[0].id, method: "qr", scannedAt: checkInDateA },
  });
  await prisma.checkIn.create({
    data: { ticketBookingId: paidBookings[1].id, method: "qr", scannedAt: checkInDateB },
  });

  // Linked Exhibition checkout writes EventTicketOrder/EventTicket/EventTicketCheckIn
  // records, and the older bookings above are converted into the same records (below).
  // Reconcile them against the same Exhibition and legacy TicketType mapping.
  const exhibitionLink = await prisma.exhibition.findUniqueOrThrow({
    where: { id: exhibitionId },
    select: { eventId: true },
  });
  assert.ok(exhibitionLink.eventId, "analytics fixture must have a canonical linked Event");
  const linkedEventId = exhibitionLink.eventId;
  const linkedEvent = await prisma.event.findUniqueOrThrow({
    where: { id: linkedEventId },
    select: { startDate: true },
  });
  assert.ok(linkedEvent.startDate, "linked Event fixture must have a visit date");
  const linkedVisitDate = linkedEvent.startDate.toISOString().slice(0, 10);
  const linkedCheckInAt = new Date(linkedEvent.startDate);
  linkedCheckInAt.setUTCHours(17, 15, 0, 0);
  const linkedEventTicketType = await prisma.eventTicketType.create({
    data: {
      eventId: linkedEventId,
      legacyTicketTypeId: ticketType.id,
      name: ticketType.name,
      capacity: ticketType.quantity,
      price: 0,
      currency: "INR",
      maxPerOrder: 10,
      status: "ACTIVE",
    },
  });
  linkedEventTicketTypeIds.push(linkedEventTicketType.id);

  const visitorEmail = `linked-analytics-reconcile-${ts}@example.com`;
  const visitorSignupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `linked-analytics:${ts}` },
    body: JSON.stringify({
      email: visitorEmail,
      password: "TestPassword123!",
      fullName: "Linked Analytics Visitor",
      userType: "visitor",
    }),
  });
  assert.equal(visitorSignupResponse.status, 201, await visitorSignupResponse.clone().text());
  const visitorSignup = await visitorSignupResponse.json() as { token: string; user: { id: string } };
  visitorUserIds.push(visitorSignup.user.id);

  let linkedOrderId = "";
  let linkedPaymentId = "";
  {
    const reservationResponse = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${visitorSignup.token}` },
      body: JSON.stringify({
        eventTicketTypeId: linkedEventTicketType.id,
        attendeeName: "Linked Analytics Attendee",
        attendeeEmail: visitorEmail,
        quantity: 2,
        visitDate: linkedVisitDate,
      }),
    });
    const reservationBody = await reservationResponse.json() as { reservation: { id: string } };
    assert.equal(reservationResponse.status, 201, JSON.stringify(reservationBody));
    linkedEventReservationIds.push(reservationBody.reservation.id);

    const orderResponse = await fetch(`${baseUrl}/api/event-ticket-orders`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${visitorSignup.token}` },
      body: JSON.stringify({ reservationId: reservationBody.reservation.id }),
    });
    const orderBody = await orderResponse.json() as { order: { id: string; status: string }; payment: { id: string } };
    assert.equal(orderResponse.status, 201, JSON.stringify(orderBody));
    assert.equal(orderBody.order.status, "PAID");
    linkedOrderId = orderBody.order.id;
    linkedPaymentId = orderBody.payment.id;
    linkedEventOrderIds.push(linkedOrderId);
    linkedEventPaymentIds.push(linkedPaymentId);

    const issuedTickets = await prisma.eventTicket.findMany({
      where: { eventTicketOrderId: linkedOrderId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    assert.equal(issuedTickets.length, 2, "the linked Event order must issue both purchased tickets");
    linkedEventTicketIds.push(...issuedTickets.map((ticket) => ticket.id));

    // The free-order path provides deterministic paid source records without a
    // provider call. Set matching persisted amounts/timestamps as an analytics
    // fixture so revenue and date buckets can be reconciled exactly.
    await prisma.$transaction(async (tx) => {
      await tx.eventTicketType.update({
        where: { id: linkedEventTicketType.id },
        data: { price: 200 },
      });
      await tx.eventTicketReservation.update({
        where: { id: reservationBody.reservation.id },
        data: { unitPrice: 200 },
      });
      await tx.eventTicketOrder.update({
        where: { id: linkedOrderId },
        data: { unitPrice: 200, subtotal: 400, totalAmount: 400, createdAt: analyticsDateB },
      });
      await tx.payment.update({
        where: { id: linkedPaymentId },
        data: { amount: 400, baseAmount: 400, organizerAmount: 400, status: "paid" },
      });
      await tx.eventTicket.update({
        where: { id: issuedTickets[0].id },
        data: { status: "USED", checkedInAt: linkedCheckInAt },
      });
      const checkIn = await tx.eventTicketCheckIn.create({
        data: {
          eventTicketId: issuedTickets[0].id,
          eventId: linkedEventId,
          scannedByUserId: organizer.userId,
          method: "QR",
          scannedAt: linkedCheckInAt,
        },
      });
      linkedEventCheckInIds.push(checkIn.id);
    });
  }

  // The older bookings become Event ticket orders: one ticket per person, each with the group's door scan.
  const conversion = await convertLegacyTicketBookings({ exhibitionId });
  assert.equal(conversion.converted, 2, JSON.stringify(conversion.skipped));
  const convertedOrders = await prisma.eventTicketOrder.findMany({
    where: { legacyTicketBookingId: { in: paidBookings.map((booking) => booking.id) } },
    select: { id: true },
  });
  assert.equal(convertedOrders.length, 2);
  convertedOrderIds.push(...convertedOrders.map((order) => order.id));

  const exhibitor = await applyAsExhibitor(baseUrl, exhibitionId, "exhibition-analytics-reconciliation-exhibitor", ts);
  await prisma.exhibitionExhibitor.update({
    where: { id: exhibitor.participationId },
    data: { status: "confirmed", confirmedAt: new Date() },
  });
  const participationId = exhibitor.participationId;
  const business = await prisma.exhibitionExhibitor.findUniqueOrThrow({
    where: { id: participationId },
    select: { exhibitorBusinessId: true, business: { select: { companyName: true } } },
  });
  const businessName = business.business.companyName ?? "Unnamed business";

  await prisma.stall.createMany({
    data: [
      { exhibitionId, code: `AN-AVAILABLE-${ts}`, status: "available", price: 1000 },
      { exhibitionId, code: `AN-RESERVED-${ts}`, status: "reserved", price: 1500, exhibitionExhibitorId: participationId },
      { exhibitionId, code: `AN-SOLD-${ts}`, status: "sold", price: 2500, exhibitionExhibitorId: participationId },
    ],
  });
  const soldStall = await prisma.stall.findFirstOrThrow({
    where: { exhibitionId, code: `AN-SOLD-${ts}` },
    select: { id: true },
  });
  await prisma.stallBooking.create({
    data: {
      stallId: soldStall.id,
      exhibitionId,
      exhibitionExhibitorId: participationId,
      buyerName: "Reconciliation Stall Buyer",
      buyerEmail: `stall-analytics-reconcile-${ts}@example.com`,
      amountPaid: 2500,
      paymentStatus: "paid",
    },
  });

  const createdLeads = await prisma.lead.createMany({
    data: [
      { exhibitionExhibitorId: participationId, visitorName: "New Lead", visitorEmail: `new-lead-${ts}@example.com`, status: "new" },
      { exhibitionExhibitorId: participationId, visitorName: "Contacted Lead", visitorEmail: `contacted-lead-${ts}@example.com`, status: "contacted" },
      { exhibitionExhibitorId: participationId, visitorName: "Converted Lead", visitorEmail: `converted-lead-${ts}@example.com`, status: "converted" },
      { exhibitionExhibitorId: participationId, visitorName: "Lost Lead", visitorEmail: `lost-lead-${ts}@example.com`, status: "lost" },
    ],
  });
  assert.equal(createdLeads.count, 4);
  // Exhibition leads live in Event leads on the linked event: the old rows are converted there.
  const leadConversion = await convertLegacyLeads({ exhibitionId });
  assert.equal(leadConversion.converted, 4);
  convertedLeadIds.push(...(await prisma.eventLead.findMany({ where: { eventId: linkedEventId }, select: { id: true } })).map((l) => l.id));
  // A lead captured through the Event scanner names only the business; it still belongs to its participation.
  // An archived lead is not counted.
  await prisma.eventLead.createMany({
    data: [
      { eventId: linkedEventId, exhibitorBusinessId: business.exhibitorBusinessId, visitorName: "Scanner Lead", status: "QUALIFIED" },
      { eventId: linkedEventId, exhibitorBusinessId: business.exhibitorBusinessId, visitorName: "Archived Lead", status: "ARCHIVED", archivedAt: new Date() },
    ],
  });


  const analytics = await getExhibitionAnalytics(exhibitionId, {
    includeRevenue: true,
    includeLeads: true,
  });

  // Visitors-over-time counts paid orders, while ticket sales sum order
  // quantities. Keep these distinct so an analytics regression cannot conflate
  // orders with attendees.
  assert.equal(sum(analytics.visitorsOverTime.map((row) => row.count)), paidBookings.length + 1);
  const sourceEventCheckIns = await prisma.eventTicketCheckIn.findMany({
    where: { eventId: linkedEventId },
    select: { scannedAt: true },
  });
  assert.deepEqual(
    analytics.visitorsOverTime,
    groupCountsByDate([...paidBookings.map((booking) => booking.createdAt), analyticsDateB]),
    "visitor daily buckets must count converted and checkout paid orders",
  );
  assert.deepEqual(
    analytics.checkInsOverTime,
    groupCountsByDate(sourceEventCheckIns.map((record) => record.scannedAt)),
    "check-in daily buckets must count every Event scan timestamp",
  );
  assert.deepEqual(
    analytics.peakEntryPeriods,
    groupCountsByHour(sourceEventCheckIns.map((record) => new Date(record.scannedAt.getTime() + INDIA_OFFSET_MS).getUTCHours())),
    "peak-entry hour buckets must count every Event scan timestamp",
  );
  // Booking A (2 people) had one group scan; converted, each of its 2 tickets carries that scan.
  assert.equal(sourceEventCheckIns.length, 4);
  assert.deepEqual(analytics.visitorsOverTime, [
    { date: analyticsDateA.toISOString().slice(0, 10), count: 1 },
    { date: analyticsDateB.toISOString().slice(0, 10), count: 2 },
  ]);
  assert.deepEqual(analytics.checkInsOverTime, [
    { date: checkInDateA.toISOString().slice(0, 10), count: 2 },
    { date: checkInDateB.toISOString().slice(0, 10), count: 1 },
    { date: linkedCheckInAt.toISOString().slice(0, 10), count: 1 },
  ]);
  assert.deepEqual(analytics.peakEntryPeriods, [{ hour: 16, count: 2 }, { hour: 22, count: 2 }]);

  const sourceTicketType = { id: ticketType.id, name: ticketType.name, quantity: ticketType.quantity, bookings: paidBookings };
  const ticketSale = analytics.ticketSales.find((row) => row.ticketTypeId === ticketType.id);
  assert.ok(ticketSale, "analytics must include the created ticket type");
  assert.deepEqual(ticketSale, {
    ticketTypeId: sourceTicketType.id,
    name: sourceTicketType.name,
    capacity: sourceTicketType.quantity,
    sold: sum(sourceTicketType.bookings.map((booking) => booking.quantity)) + 2,
    revenue: sum(sourceTicketType.bookings.map((booking) => Number(booking.amountPaid))) + 400,
  });
  assert.equal(ticketSale.sold, 5, "ticket sales must include converted bookings and linked Event order quantity");
  assert.equal(ticketSale.revenue, 1000, "ticket revenue must include converted booking amounts and linked Event order totals");

  // Regression: non-finance roles may see ticket sales volume but must not
  // receive ticket-type revenue through the breakdown when includeRevenue=false.
  const nonFinanceAnalytics = await getExhibitionAnalytics(exhibitionId, {
    includeRevenue: false,
    includeLeads: false,
  });
  const nonFinanceTicketSale = nonFinanceAnalytics.ticketSales.find((row) => row.ticketTypeId === ticketType.id);
  assert.ok(nonFinanceTicketSale, "non-finance analytics must retain ticket sales volume");
  assert.equal(nonFinanceTicketSale.sold, 5);
  assert.equal(nonFinanceTicketSale.revenue, null, "ticket-type revenue must be hidden without payment:view");
  assert.equal(nonFinanceAnalytics.revenue, null, "aggregate revenue must remain hidden without payment:view");

  const stallGroups = await prisma.stall.groupBy({
    by: ["status"],
    where: { exhibitionId },
    _count: { _all: true },
  });
  const expectedStallOccupancy = {
    total: stallGroups.reduce((total, row) => total + row._count._all, 0),
    sold: stallGroups.find((row) => row.status === "sold")?._count._all ?? 0,
    reserved: stallGroups.find((row) => row.status === "reserved")?._count._all ?? 0,
    available: stallGroups.find((row) => row.status === "available")?._count._all ?? 0,
  };
  assert.deepEqual(analytics.stallOccupancy, expectedStallOccupancy);
  assert.deepEqual(analytics.stallOccupancy, { total: 3, sold: 1, reserved: 1, available: 1 });

  const sourceConfirmedExhibitors = await prisma.exhibitionExhibitor.count({
    where: { exhibitionId, status: "confirmed" },
  });
  assert.equal(analytics.exhibitorsCount, sourceConfirmedExhibitors);
  assert.equal(analytics.exhibitorsCount, 1);

  const liveLeads = { eventId: linkedEventId, archivedAt: null, status: { not: "ARCHIVED" as const } };
  const leadGroups = await prisma.eventLead.groupBy({
    by: ["status"],
    where: liveLeads,
    _count: { _all: true },
  });
  const expectedLeadByStatus: Record<string, number> = {};
  for (const row of leadGroups) expectedLeadByStatus[row.status.toLowerCase()] = row._count._all;
  const sourceLeadCount = await prisma.eventLead.count({ where: liveLeads });
  assert.deepEqual(analytics.leads, {
    total: sourceLeadCount,
    byStatus: expectedLeadByStatus,
  });
  assert.deepEqual(analytics.leads, {
    total: 5,
    byStatus: { new: 1, contacted: 1, qualified: 1, converted: 1, lost: 1 },
  });

  const expectedLeadsPerExhibitor = [{ exhibitionExhibitorId: participationId, name: businessName, leadCount: sourceLeadCount }];
  assert.deepEqual(analytics.leadsPerExhibitor, expectedLeadsPerExhibitor);
  assert.deepEqual(analytics.leadsPerExhibitor, [{ exhibitionExhibitorId: participationId, name: businessName, leadCount: 5 }]);
  assert.deepEqual(analytics.topExhibitors, expectedLeadsPerExhibitor.slice(0, 5));

  const stallRevenue = await prisma.stallBooking.aggregate({
    where: { exhibitionId, paymentStatus: "paid" },
    _sum: { amountPaid: true },
  });
  const expectedTicketRevenue = sum(paidBookings.map((booking) => Number(booking.amountPaid))) + 400;
  const expectedStallRevenue = Number(stallRevenue._sum.amountPaid ?? 0);
  assert.deepEqual(analytics.revenue, {
    ticket: expectedTicketRevenue,
    stall: expectedStallRevenue,
    total: expectedTicketRevenue + expectedStallRevenue,
  });
  assert.deepEqual(analytics.revenue, { ticket: 1000, stall: 2500, total: 3500 });

  const organizerDashboard = await getOrganizerDashboard([organizer.organizerId], {
    revenueOrganizerIds: [organizer.organizerId],
    leadOrganizerIds: [],
  });
  assert.equal(organizerDashboard.totalVisitors, 3, "organizer dashboard must include linked Event paid orders");
  // Scans are counted per ticket (booking A's 2 people each carry its scan) while visitors are counted per order.
  assert.equal(organizerDashboard.totalCheckIns, 4, "organizer dashboard must include linked Event check-in records");
  assert.equal(organizerDashboard.attendanceRate, 1, "every order had someone at the door: attendance is a share of orders, never above 100%");
  assert.equal(organizerDashboard.ticketRevenue, 1000, "organizer dashboard ticket revenue must include linked Event orders");
  assert.equal(organizerDashboard.totalRevenue, 3500);

  const nonFinanceDashboard = await getOrganizerDashboard([organizer.organizerId], {
    revenueOrganizerIds: [],
    leadOrganizerIds: [],
  });
  assert.equal(nonFinanceDashboard.ticketRevenue, null, "dashboard must not expose linked Event revenue without payment:view");
  assert.equal(nonFinanceDashboard.totalRevenue, null);
});
