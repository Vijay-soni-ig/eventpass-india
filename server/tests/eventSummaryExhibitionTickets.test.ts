import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer } from "./helpers/entitlementFixtures";
import { prisma } from "../src/lib/prisma";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
const orderIds: string[] = [];
after(async () => {
  try {
    await deleteExhibitionTicketOrders(orderIds);
  } finally {
    await stop();
  }
});

// Regression: the event hub showed 0 tickets sold and ₹0 for an exhibition whose
// tickets were bought through the exhibition's own checkout.
test("event summary counts an exhibition's tickets, check-ins and sales, old bookings included once converted", async () => {
  const org = await bootstrapOrganizer(baseUrl, "summary-ex", ts);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId, "fixture exhibition is linked to an Event");
  const ticketType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: org.firstExhibitionId } });
  const buyer = await prisma.user.create({ data: { email: `summary-ex-buyer-${ts}@example.com`, fullName: "Buyer", passwordHash: "x", userType: "visitor" } as never });
  const mk = (paymentStatus: "paid" | "created", amountPaid: number, quantity: number, checkInStatus = false) =>
    prisma.ticketBooking.create({ data: { exhibitionId: org.firstExhibitionId, ticketTypeId: ticketType.id, buyerUserId: buyer.id, quantity, unitPrice: 100, amountPaid, paymentStatus, attendeeName: "A", attendeeEmail: buyer.email, checkInStatus } as never });
  const paid = await mk("paid", 300, 3, true);
  await prisma.checkIn.create({ data: { ticketBookingId: paid.id, scannedByUserId: org.userId, method: "qr" } });
  await mk("created", 100, 1);
  const report = await convertLegacyTicketBookings({ exhibitionId: org.firstExhibitionId });
  assert.equal(report.converted, 2);
  orderIds.push(...(await prisma.eventTicketOrder.findMany({ where: { eventId: exhibition.eventId! }, select: { id: true } })).map((o) => o.id));

  const res = await fetch(`${baseUrl}/api/events/${exhibition.eventId}/summary`, { headers: { Authorization: `Bearer ${org.token}` } });
  assert.equal(res.status, 200, await res.clone().text());
  const { summary } = (await res.json()) as { summary: { tickets: { sold: number; used: number }; checkIns: number; money: { grossPaid: number } | null; exhibition: { paidVisitorTickets: number } | null } };
  // The screen shows tickets.sold + exhibition.paidVisitorTickets; converted bookings are Event tickets now.
  assert.equal(summary.tickets.sold, 3, "the unpaid checkout issued no tickets");
  assert.equal(summary.tickets.used, 3, "the group checked in together");
  assert.equal(summary.exhibition?.paidVisitorTickets, 0, "no old-checkout tickets are left to add");
  assert.equal(summary.checkIns, 3, "one door scan per person");
  assert.equal(summary.money?.grossPaid, 300);
});
