import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, createExhibition, setSubscription } from "./helpers/entitlementFixtures";

/**
 * The event workspace's Publish button calls POST /api/events/:id/publish for every kind of event, exhibitions
 * included. Ticket sales, check-in and stall booking read the Exhibition's own status, so publishing the Event alone
 * left the exhibition looking live while every ticket was refused ("Online ticket booking is not available").
 */

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
let organizerToken: string;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const organizer = await bootstrapOrganizer(baseUrl, "publish-linked", ts);
  organizerIds.push(organizer.organizerId);
  organizerToken = organizer.token;
  await setSubscription(organizer.organizerId, "growth-annual", "active");
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const api = (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test("publishing an exhibition's Event makes the exhibition live, so its tickets can be bought", async () => {
  const created = await createExhibition(baseUrl, organizerToken, `Publish via event ${ts}`, {
    status: "draft",
    visibility: "private",
    ticketTypes: [{ name: "General", price: 0, quantity: 50, visible: true }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const exhibitionId = created.body.exhibition.id as string;
  const { eventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { eventId: true } });
  assert.ok(eventId, "a new exhibition has a linked Event");

  const published = await api(organizerToken, "POST", `/api/events/${eventId}/publish`);
  assert.equal(published.status, 200, await published.clone().text());

  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, select: { status: true, visibility: true } });
  assert.deepEqual(exhibition, { status: "live", visibility: "public" });
  const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId! }, select: { status: true, visibility: true } });
  assert.deepEqual(event, { status: "PUBLISHED", visibility: "public" });

  const visitor = await api(null, "POST", "/api/auth/signup", {
    acceptedTerms: true,
    email: `publish-linked-visitor-${ts}@example.com`,
    password: "TestPassword123!",
    fullName: "Publish Linked Visitor",
    userType: "visitor",
  }, { "X-Test-Rate-Limit-Key": `publish-linked-visitor-${ts}` });
  assert.equal(visitor.status, 201, await visitor.clone().text());
  const { token: visitorToken } = (await visitor.json()) as { token: string };

  const ticketType = await prisma.eventTicketType.findFirstOrThrow({ where: { eventId: eventId! }, select: { id: true } });
  const startDate = (await prisma.event.findUniqueOrThrow({ where: { id: eventId! }, select: { startDate: true } })).startDate!;
  const reservation = await api(visitorToken, "POST", "/api/event-ticket-reservations", {
    eventTicketTypeId: ticketType.id,
    attendeeName: "Publish Linked Visitor",
    attendeeEmail: `publish-linked-visitor-${ts}@example.com`,
    quantity: 1,
    visitDate: startDate.toISOString().slice(0, 10),
  }, { "Idempotency-Key": `publish-linked-${ts}` });
  assert.equal(reservation.status, 201, await reservation.clone().text());
});
