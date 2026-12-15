import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const organizerIds: string[] = [];
const eventIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventTicketCheckIn.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((o) => o.paymentId) } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.organizerMembership.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("ticket pdf cleanup failed", error);
  } finally {
    await stop();
  }
});

async function signup(label: string, userType: "visitor" | "organizer") {
  const email = `pdf-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `pdf-${label}-${ts}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Pdf ${label}`, userType }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, token: body.token as string };
}

/** A published free event with two tickets bought in one order by `buyer`. */
async function twoTicketOrder(buyer: { id: string; token: string }) {
  const organizer = await signup(`organizer-${buyer.id.slice(0, 8)}`, "organizer");
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.id, role: "owner" }, select: { organizerId: true } });
  organizerIds.push(membership.organizerId);
  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId, ownerId: organizer.id, title: `Holder test ${ts}`, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public",
      startDate: new Date(Date.now() + 7 * 86_400_000), endDate: new Date(Date.now() + 8 * 86_400_000),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }, { moduleType: "CHECK_IN", enabled: true }] },
    },
  });
  eventIds.push(event.id);
  const type = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "Pass", price: 0, currency: "INR", capacity: 50, maxPerOrder: 5, status: "ACTIVE" } });
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId: event.id, eventTicketTypeId: type.id, userId: buyer.id, attendeeName: "Holder buyer", attendeeEmail: `holder-buyer-${ts}@example.com`, quantity: 2, unitPrice: 0, currency: "INR", status: "ACTIVE", expiresAt: new Date(Date.now() + 600_000) },
  });
  const res = await fetch(`${baseUrl}/api/event-ticket-orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${buyer.token}` },
    body: JSON.stringify({ reservationId: reservation.id }),
  });
  assert.equal(res.status, 201, await res.clone().text());
  const tickets = await prisma.eventTicket.findMany({ where: { eventId: event.id }, orderBy: { id: "asc" } });
  assert.equal(tickets.length, 2);
  return { eventId: event.id, tickets, organizer };
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

test("the owner downloads a real PDF of their ticket; nobody else can", async () => {
  const buyer = await signup("buyer", "visitor");
  const stranger = await signup("stranger", "visitor");
  const { tickets, eventId } = await twoTicketOrder(buyer);
  // A name in Devanagari and a rupee amount must not break the document.
  await prisma.eventTicket.update({ where: { id: tickets[0].id }, data: { attendeeName: "आशा Patel" } });
  await prisma.event.update({ where: { id: eventId }, data: { startTime: "10:00", endTime: "18:30", venue: "Sample Hall", city: "Ahmedabad" } });

  const ok = await fetch(`${baseUrl}/api/event-tickets/${tickets[0].id}/pdf`, { headers: auth(buyer.token) });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "application/pdf");
  assert.match(ok.headers.get("content-disposition") ?? "", /attachment; filename="ticket-.*\.pdf"/);
  assert.equal(ok.headers.get("cache-control"), "private, no-store");
  const bytes = Buffer.from(await ok.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(bytes.length > 5_000, "a real page with a QR image, not an empty file");

  const foreign = await fetch(`${baseUrl}/api/event-tickets/${tickets[0].id}/pdf`, { headers: auth(stranger.token) });
  assert.equal(foreign.status, 404, "another user must not learn the ticket exists");
  const anonymous = await fetch(`${baseUrl}/api/event-tickets/${tickets[0].id}/pdf`);
  assert.equal(anonymous.status, 401);
});

test("a cancelled ticket has no PDF", async () => {
  const buyer = await signup("cancelled", "visitor");
  const { tickets } = await twoTicketOrder(buyer);
  await prisma.eventTicket.update({ where: { id: tickets[0].id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
  const res = await fetch(`${baseUrl}/api/event-tickets/${tickets[0].id}/pdf`, { headers: auth(buyer.token) });
  assert.equal(res.status, 409);
});

test("the PDF carries the same QR the ticket page shows", async () => {
  const buyer = await signup("qr", "visitor");
  const { tickets } = await twoTicketOrder(buyer);
  const { loadTicketPdfInput } = await import("../src/lib/ticketPdfData");
  const loaded = await loadTicketPdfInput(tickets[0].id, buyer.id);
  assert.ok(loaded);
  const qr = await (await fetch(`${baseUrl}/api/event-tickets/${tickets[0].id}/qr`, { headers: auth(buyer.token) })).json();
  assert.equal(loaded!.input.qrPayload, qr.payload);
  assert.equal(loaded!.input.ticketCode, tickets[0].ticketCode);
});
