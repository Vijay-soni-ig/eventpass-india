import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, cleanupOrphanFreePayments } from "./helpers/entitlementFixtures";
import { deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";
import { convertLegacyTicketBookings } from "../src/lib/legacyTicketConversion";

// "Ticket holders" reached only people whose ticket had not been scanned yet: once someone checked in, they stopped
// getting updates (a multi-day event, a change of venue mid-event). An exhibition's older ticket buyers were never
// reached. And two sends of one draft raced instead of the second being refused.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const userIds: string[] = [];
const campaignIds: string[] = [];
const convertedOrderIds: string[] = [];
const cleanup: { tickets: string[]; orders: string[]; reservations: string[]; payments: string[] } = { tickets: [], orders: [], reservations: [], payments: [] };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    for (const id of campaignIds) {
      const intents = await prisma.$queryRaw<Array<{ intent_id: string | null }>>`SELECT intent_id FROM whatsapp_campaign_recipients WHERE campaign_id = ${id}::uuid`;
      await prisma.$executeRaw`DELETE FROM whatsapp_campaign_recipients WHERE campaign_id = ${id}::uuid`;
      const intentIds = intents.map((row) => row.intent_id).filter((value): value is string => Boolean(value));
      if (intentIds.length) await prisma.notificationIntent.deleteMany({ where: { id: { in: intentIds } } });
      await prisma.$executeRaw`DELETE FROM whatsapp_campaigns WHERE id = ${id}::uuid`;
    }
    await deleteExhibitionTicketOrders(convertedOrderIds);
    await prisma.eventTicket.deleteMany({ where: { id: { in: cleanup.tickets } } });
    await prisma.eventTicketReservation.deleteMany({ where: { id: { in: cleanup.reservations } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: cleanup.orders } } });
    await prisma.payment.deleteMany({ where: { id: { in: cleanup.payments } } });
    await prisma.whatsAppConsent.deleteMany({ where: { userId: { in: userIds } } });
    await cleanupOrganizers(organizerIds);
    await cleanupOrphanFreePayments();
    await prisma.ticketBooking.deleteMany({ where: { buyerUserId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

const auth = (token: string, init: RequestInit = {}) => ({ ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });

test("ticket holders include people already checked in and an exhibition's older bookings; a second send is refused", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "wa-holders", ts);
  organizerIds.push(owner.organizerId);
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true } })).eventId!;
  const legacyType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: owner.firstExhibitionId } });
  const eventType = await prisma.eventTicketType.findUniqueOrThrow({ where: { legacyTicketTypeId: legacyType.id } });

  // Three opted-in people: one already checked in through the Event checkout, one with an older booking, one refunded.
  const people = await Promise.all([0, 1, 2].map((i) => prisma.user.create({ data: { email: `wa-holder-${i}-${ts}@example.com`, passwordHash: "unused", fullName: `Holder ${i}`, userType: "visitor" } })));
  userIds.push(...people.map((p) => p.id));
  for (const [i, person] of people.entries()) {
    await prisma.whatsAppConsent.create({ data: { userId: person.id, phoneE164: `+9198000${ts % 10000}${i}`.slice(0, 15), status: "OPTED_IN", source: "test", consentText: "test" } });
  }

  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "free", status: "paid", pricingVersionId: pricingVersion.id } });
  cleanup.payments.push(payment.id);
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: eventType.id, userId: people[0].id, attendeeName: "Holder 0", attendeeEmail: people[0].email, quantity: 1, unitPrice: 0, currency: "INR", status: "CONVERTED", expiresAt: new Date(Date.now() + 600_000) },
  });
  cleanup.reservations.push(reservation.id);
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, reservations: { connect: { id: reservation.id } }, userId: people[0].id, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" },
  });
  cleanup.orders.push(order.id);
  const ticket = await prisma.eventTicket.create({
    data: { eventId, eventTicketOrderId: order.id, eventTicketTypeId: eventType.id, userId: people[0].id, attendeeName: "Holder 0", attendeeEmail: people[0].email, ticketCode: `WA${ts}`.slice(0, 30), qrTokenHash: crypto.randomUUID(), status: "USED" },
  });
  cleanup.tickets.push(ticket.id);

  await prisma.ticketBooking.create({ data: { exhibitionId: owner.firstExhibitionId, ticketTypeId: legacyType.id, buyerUserId: people[1].id, quantity: 1, unitPrice: 0, amountPaid: 0, paymentStatus: "paid" } });
  await prisma.ticketBooking.create({ data: { exhibitionId: owner.firstExhibitionId, ticketTypeId: legacyType.id, buyerUserId: people[2].id, quantity: 1, unitPrice: 0, amountPaid: 0, paymentStatus: "refunded" } });
  // Older bookings are converted into Event ticket orders on the exhibition's event (one paid, one refunded).
  const conversion = await convertLegacyTicketBookings({ exhibitionId: owner.firstExhibitionId });
  assert.equal(conversion.converted, 2, JSON.stringify(conversion.skipped));
  const converted = await prisma.eventTicketOrder.findMany({ where: { eventId, legacyTicketBookingId: { not: null } }, select: { id: true, status: true } });
  convertedOrderIds.push(...converted.map((o) => o.id));
  assert.deepEqual(converted.map((o) => o.status).sort(), ["PAID", "REFUNDED"]);

  const preview = await fetch(`${baseUrl}/api/organizer/whatsapp-campaigns/audience?eventId=${eventId}&audience=TICKET_HOLDERS`, auth(owner.token));
  assert.deepEqual(await preview.json(), { audience: "TICKET_HOLDERS", total: 2, optedIn: 2 }, "the checked-in holder and the older booking; not the refund");

  const created = await fetch(`${baseUrl}/api/organizer/whatsapp-campaigns`, auth(owner.token, {
    method: "POST",
    body: JSON.stringify({ eventId, name: `Holders ${ts}`, message: "Hall B opens at 10", audience: "TICKET_HOLDERS" }),
  }));
  const campaignId = (await created.json()).campaign.id as string;
  campaignIds.push(campaignId);

  const [first, second] = await Promise.all([
    fetch(`${baseUrl}/api/organizer/whatsapp-campaigns/${campaignId}/send`, auth(owner.token, { method: "POST" })),
    fetch(`${baseUrl}/api/organizer/whatsapp-campaigns/${campaignId}/send`, auth(owner.token, { method: "POST" })),
  ]);
  const statuses = [first.status, second.status].sort();
  assert.deepEqual(statuses, [202, 409], "one send wins, the other is told it is already being sent");
  const recipients = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*)::bigint AS count FROM whatsapp_campaign_recipients WHERE campaign_id = ${campaignId}::uuid`;
  assert.equal(Number(recipients[0].count), 2, "each person is queued once");
});
