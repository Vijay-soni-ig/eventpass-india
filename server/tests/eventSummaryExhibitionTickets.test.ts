import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer } from "./helpers/entitlementFixtures";
import { prisma } from "../src/lib/prisma";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => { await stop(); });

// Regression: the event hub showed 0 tickets sold and ₹0 for an exhibition whose
// tickets were bought through the exhibition's own checkout.
test("event summary counts tickets, check-ins and sales from the exhibition checkout", async () => {
  const org = await bootstrapOrganizer(baseUrl, "summary-ex", ts);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } });
  assert.ok(exhibition.eventId, "fixture exhibition is linked to an Event");
  const ticketType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: org.firstExhibitionId } });
  const buyer = await prisma.user.create({ data: { email: `summary-ex-buyer-${ts}@example.com`, fullName: "Buyer", passwordHash: "x", userType: "visitor" } as never });
  const mk = (paymentStatus: "paid" | "created", amountPaid: number, quantity: number, checkInStatus = false) =>
    prisma.ticketBooking.create({ data: { exhibitionId: org.firstExhibitionId, ticketTypeId: ticketType.id, buyerUserId: buyer.id, quantity, unitPrice: 100, amountPaid, paymentStatus, attendeeName: "A", attendeeEmail: buyer.email, checkInStatus } as never });
  await mk("paid", 300, 3, true);
  await mk("created", 100, 1);

  const res = await fetch(`${baseUrl}/api/events/${exhibition.eventId}/summary`, { headers: { Authorization: `Bearer ${org.token}` } });
  assert.equal(res.status, 200, await res.clone().text());
  const { summary } = (await res.json()) as { summary: { checkIns: number; money: { grossPaid: number } | null; exhibition: { paidVisitorTickets: number } | null } };
  assert.equal(summary.exhibition?.paidVisitorTickets, 3, "unpaid booking is not counted");
  assert.equal(summary.checkIns, 1);
  assert.equal(summary.money?.grossPaid, 300);
});
