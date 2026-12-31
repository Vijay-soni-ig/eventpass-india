import assert from "node:assert/strict";
import { openDoors } from "./helpers/phase21bFixtures";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { getEventTicketByQrPayload } from "../src/lib/eventTicketIssuance";
import { convertLegacyTicketBookings, undoLegacyTicketConversion } from "../src/lib/legacyTicketConversion";
import { createLegacyTicketBooking } from "./helpers/legacyTicketBooking";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, createExhibition, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const visitorUserIds: string[] = [];
let exhibitionId = "";

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  if (exhibitionId) await undoLegacyTicketConversion({ exhibitionId });
  if (visitorUserIds.length) await prisma.ticketBooking.deleteMany({ where: { buyerUserId: { in: visitorUserIds } } });
  await cleanupOrganizers(organizerIds);
  if (visitorUserIds.length) await prisma.user.deleteMany({ where: { id: { in: visitorUserIds } } });
  await stop();
  await prisma.$disconnect();
});

test("an old exhibition QR still opens the door after its booking is converted: one person per scan", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "legacy-qr-door", ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const created = await createExhibition(baseUrl, owner.token, "Legacy QR Door Expo", {
    status: "live",
    visibility: "public",
    startDate: "2030-05-01",
    endDate: "2030-05-01",
    venue: "Door Hall",
    city: "Pune",
    ticketTypes: [{ name: "Entry", price: 0, quantity: 50, taxPercent: 0, visible: true }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  exhibitionId = created.body.exhibition.id;
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } })).eventId!;
  const visitor = await signupUser(baseUrl, `legacy-qr-${ts}@example.com`, "Ravi Kumar", "visitor");
  visitorUserIds.push(visitor.userId);

  const { booking } = await createLegacyTicketBooking({
    buyerUserId: visitor.userId, exhibitionId, ticketTypeId: created.body.exhibition.ticketTypes[0].id,
    quantity: 2, attendeeName: "Ravi Kumar", attendeeEmail: `legacy-qr-${ts}@example.com`,
  });
  const report = await convertLegacyTicketBookings({ exhibitionId });
  assert.equal(report.converted, 1);

  const scan = () => fetch(`${baseUrl}/api/event-ticket-check-ins`, {
    method: "POST",
    headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ qrPayload: booking.qrCode, eventId }),
  });
  await openDoors(eventId);
  const first = await scan();
  assert.equal(first.status, 200, await first.clone().text());
  const second = await scan();
  assert.equal(second.status, 200, await second.clone().text());
  const third = await scan();
  assert.equal(third.status, 409, "a group of 2 gets in with 2 scans");

  const tickets = await prisma.eventTicket.findMany({ where: { eventId }, orderBy: { createdAt: "asc" } });
  assert.equal(tickets.length, 2);
  assert.ok(tickets.every((ticket) => ticket.status === "USED"), "each scan used a different ticket of the group");

  const holder = await getEventTicketByQrPayload(booking.qrCode.toUpperCase());
  assert.equal(holder?.id, tickets.find((ticket) => ticket.legacyQrCode)?.id, "outside the door the QR is the booker's own ticket, in any letter case");

  const lookup = await fetch(`${baseUrl}/api/event-ticket-check-ins/lookup?eventId=${eventId}&q=${booking.qrCode.slice(0, 8).toUpperCase()}`, {
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  const found = await lookup.json();
  assert.equal(lookup.status, 200, JSON.stringify(found));
  assert.ok(found.tickets.some((ticket: { id: string }) => tickets.some((t) => t.id === ticket.id)), "the old 8-character ticket code still finds the ticket");

  const unknown = await fetch(`${baseUrl}/api/event-ticket-check-ins`, {
    method: "POST",
    headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ qrPayload: "00000000-0000-4000-8000-000000000000", eventId }),
  });
  assert.equal(unknown.status, 404, "a UUID that is no ticket is not found");

  // An old /my-tickets/<booking id> link opens the booker's ticket; for anyone else the booking does not exist.
  const fromLink = await fetch(`${baseUrl}/api/event-tickets/from-booking/${booking.id}`, { headers: { Authorization: `Bearer ${visitor.token}` } });
  const link = await fromLink.json();
  assert.equal(fromLink.status, 200, JSON.stringify(link));
  assert.ok(tickets.some((ticket) => ticket.id === link.ticketId), "the link opens a ticket of the converted order");
  const stranger = await signupUser(baseUrl, `legacy-qr-stranger-${ts}@example.com`, "Someone Else", "visitor");
  visitorUserIds.push(stranger.userId);
  const strangerLink = await fetch(`${baseUrl}/api/event-tickets/from-booking/${booking.id}`, { headers: { Authorization: `Bearer ${stranger.token}` } });
  assert.equal(strangerLink.status, 404);
});
