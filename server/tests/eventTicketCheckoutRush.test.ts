import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

/**
 * A rush for one event: more buyers at the same moment than the database pool has connections. Checkout holds the
 * Event lock while it prices the order, so nothing inside that transaction may ask the pool for a second
 * connection. When it did, the waiting buyers held every other connection and all of them timed out with a 500.
 *
 * 18 buyers plus the organizer stay under the sign-up limit of 20 per IP and still outnumber the default pool.
 */
const BUYERS = 18;
const PLACES = 12;

let baseUrl: string;
let stop: () => Promise<void>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
  await prisma.$disconnect();
});

async function signup(email: string, userType: "organizer" | "visitor") {
  const response = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Rush ${userType}`, userType }),
  });
  const body = await response.json();
  assert.equal(response.status, 201, JSON.stringify(body));
  return { ...(body as { token: string; user: { id: string } }), email };
}

test("a rush of simultaneous checkouts sells every place once and never answers with a server error", async () => {
  const suffix = Date.now();
  const organizer = await signup(`rush-org-${suffix}@example.com`, "organizer");
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: organizer.user.id, status: "active" } });
  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId,
      ownerId: organizer.user.id,
      title: `Rush ${suffix}`,
      eventType: "CONFERENCE",
      status: "PUBLISHED",
      visibility: "public",
      startDate: new Date("2030-01-01T10:00:00Z"),
      endDate: new Date("2030-01-01T18:00:00Z"),
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }] },
    },
  });
  const ticket = await prisma.eventTicketType.create({
    data: { eventId: event.id, name: "Rush Pass", price: 0, currency: "INR", capacity: PLACES, maxPerOrder: 1, status: "ACTIVE" },
  });
  const buyers = [];
  for (let i = 0; i < BUYERS; i += 1) buyers.push(await signup(`rush-${i}-${suffix}@example.com`, "visitor"));

  const statuses = await Promise.all(buyers.map(async (buyer) => {
    const response = await fetch(`${baseUrl}/api/event-ticket-orders/checkout`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${buyer.token}` },
      body: JSON.stringify({ lines: [{ eventTicketTypeId: ticket.id, quantity: 1 }], attendeeName: "Rush Visitor", attendeeEmail: buyer.email }),
    });
    await response.text();
    return response.status;
  }));

  const count = (status: number) => statuses.filter((value) => value === status).length;
  assert.deepEqual({ sold: count(201), soldOut: count(409), other: BUYERS - count(201) - count(409) }, { sold: PLACES, soldOut: BUYERS - PLACES, other: 0 });
  assert.equal(await prisma.eventTicket.count({ where: { eventId: event.id } }), PLACES);
});
