import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// Ticket orders remember which link the buyer came from; the organizer's event analytics group paid sales by it.

let baseUrl: string;
let stop: () => Promise<void>;

const ts = Date.now();
const password = "TestPassword123!";
const eventIds: string[] = [];
const userIds: string[] = [];
let eventId: string;
let freeId: string;
let organizerToken: string;
let visitorAToken: string;
let visitorBToken: string;
let visitorCToken: string;

async function signup(email: string, userType: "visitor" | "organizer") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, fullName: "Checkout " + userType, userType }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  userIds.push(body.user.id);
  return { id: body.user.id as string, token: body.token as string };
}

async function createEvent(organizerId: string, ownerId: string, title: string) {
  const event = await prisma.event.create({
    data: {
      organizerId,
      ownerId,
      title,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date(Date.now() + 7 * 86_400_000),
      endDate: new Date(Date.now() + 8 * 86_400_000),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }, { moduleType: "ANALYTICS", enabled: true }] },
    },
  });
  eventIds.push(event.id);
  return event.id;
}

function checkout(token: string, body: unknown, idempotencyKey: string = crypto.randomUUID()) {
  return fetch(`${baseUrl}/api/event-ticket-orders/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
  });
}

const attendee = { attendeeName: "Source Buyer", attendeeEmail: `source-buyer-${ts}@example.com` };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await signup(`source-organizer-${ts}@example.com`, "organizer");
  organizerToken = organizer.token;
  const { organizerId } = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.id, role: "owner" }, select: { organizerId: true } });
  visitorAToken = (await signup(`source-visitor-a-${ts}@example.com`, "visitor")).token;
  visitorBToken = (await signup(`source-visitor-b-${ts}@example.com`, "visitor")).token;
  visitorCToken = (await signup(`source-visitor-c-${ts}@example.com`, "visitor")).token;
  eventId = await createEvent(organizerId, organizer.id, "Source Summit");
  freeId = (await prisma.eventTicketType.create({ data: { eventId, name: "Community pass", price: 0, capacity: 50, currency: "INR", maxPerOrder: 5, status: "ACTIVE" } })).id;
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { id: { in: orders.map((order) => order.id) } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: orders.map((order) => order.paymentId) } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((order) => order.paymentId) } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("the source of a ticket order is cleaned, stored and grouped in the organizer's analytics", async () => {
  const lines = [{ eventTicketTypeId: freeId, quantity: 1 }];
  const a = await checkout(visitorAToken, { ...attendee, lines, source: " WhatsApp Group!! ", campaign: "Launch Week" });
  assert.equal(a.status, 201, await a.clone().text());
  const b = await checkout(visitorBToken, { ...attendee, attendeeEmail: `b-${ts}@example.com`, lines: [{ eventTicketTypeId: freeId, quantity: 2 }], source: "whatsapp-group" });
  assert.equal(b.status, 201);
  const c = await checkout(visitorCToken, { ...attendee, attendeeEmail: `c-${ts}@example.com`, lines });
  assert.equal(c.status, 201);

  const stored = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: (await a.json()).order.id }, select: { source: true, campaign: true } });
  assert.deepEqual(stored, { source: "whatsapp-group", campaign: "launch-week" });

  const res = await fetch(`${baseUrl}/api/organizer/event-analytics/${eventId}`, { headers: { Authorization: `Bearer ${organizerToken}` } });
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  const bySource = new Map((body.salesBySource as Array<{ source: string | null; orders: number; tickets: number }>).map((row) => [row.source, row]));
  assert.equal(bySource.get("whatsapp-group")?.orders, 2);
  assert.equal(bySource.get("whatsapp-group")?.tickets, 3);
  assert.equal(bySource.get(null)?.orders, 1, "an order with no tag is direct");
});

test("a script in the source is cleaned to harmless text", async () => {
  const res = await checkout(visitorAToken, { ...attendee, attendeeEmail: `x-${ts}@example.com`, lines: [{ eventTicketTypeId: freeId, quantity: 1 }], source: "<script>alert(1)</script>" }, crypto.randomUUID());
  assert.equal(res.status, 201, await res.clone().text());
  const order = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: (await res.json()).order.id }, select: { source: true } });
  assert.match(order.source ?? "", /^[a-z0-9_-]+$/);
});
