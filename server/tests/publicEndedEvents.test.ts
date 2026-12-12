import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { eventHasEnded } from "../src/lib/eventLifecycle";
import { startTestServer } from "./helpers/testServer";

// A finished event must keep its page and stop selling. Nothing moves PUBLISHED events to
// COMPLETED on its own, so "ended" is read from the dates as well as the status.
const ts = Date.now();
const DAY = 86400000;
const day = (offset: number) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + offset));
const password = "TestPassword123!";
let baseUrl: string;
let stop: () => Promise<void>;
const eventIds: string[] = [];
const userEmails: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { email: { in: userEmails } } });
  } finally {
    await stop();
  }
});

async function makeEvent(label: string, opts: { status: "PUBLISHED" | "COMPLETED"; start: number; end: number; modules?: Array<"TICKETING" | "REGISTRATION"> }) {
  const owner = await prisma.user.findFirstOrThrow({ where: { email: "org1.owner@eventpass.test" }, select: { id: true } });
  const membership = await prisma.organizerMembership.findFirstOrThrow({ where: { userId: owner.id }, select: { organizerId: true } });
  const event = await prisma.event.create({
    data: {
      organizerId: membership.organizerId, ownerId: owner.id, title: `Ended ${label} ${ts}`, eventType: "CONFERENCE",
      status: opts.status, visibility: "public", startDate: day(opts.start), endDate: day(opts.end), city: `EndedCity${ts}`, venue: "Hall",
      moduleEnablements: { create: (opts.modules ?? ["TICKETING"]).map((moduleType) => ({ moduleType, enabled: true })) },
      ticketTypes: { create: [{ name: "General", price: 500, capacity: 20, sortOrder: 0 }] },
    },
    select: { id: true, ticketTypes: { select: { id: true } } },
  });
  eventIds.push(event.id);
  return { id: event.id, ticketTypeId: event.ticketTypes[0].id };
}

async function visitorToken() {
  const email = `ended-${ts}-${userEmails.length}@example.com`;
  userEmails.push(email);
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ acceptedTerms: true, email, password, fullName: "Ended Visitor", userType: "visitor" }),
  });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  return { token: body.token as string, email };
}

test("eventHasEnded: the end date's own day is still open, the day after is over, COMPLETED is always over", () => {
  const noon = new Date(Date.UTC(2026, 11, 11, 12));
  assert.equal(eventHasEnded({ status: "PUBLISHED", endDate: new Date(Date.UTC(2026, 11, 11)) }, noon), false);
  assert.equal(eventHasEnded({ status: "PUBLISHED", endDate: new Date(Date.UTC(2026, 11, 10)) }, noon), true);
  assert.equal(eventHasEnded({ status: "PUBLISHED", startDate: new Date(Date.UTC(2026, 11, 10)), endDate: null }, noon), true);
  assert.equal(eventHasEnded({ status: "COMPLETED", endDate: new Date(Date.UTC(2027, 0, 1)) }, noon), true);
  assert.equal(eventHasEnded({ status: "PUBLISHED" }, noon), false);
});

test("a COMPLETED event still opens, and says it has ended", async () => {
  const done = await makeEvent("completed", { status: "COMPLETED", start: -4, end: -3 });
  const res = await fetch(`${baseUrl}/api/public/events/${done.id}`);
  assert.equal(res.status, 200, await res.clone().text());
  const body = (await res.json()) as { event: { id: string; status: string }; ended: boolean };
  assert.equal(body.event.id, done.id);
  assert.equal(body.ended, true);
});

test("a PUBLISHED event whose dates are over also opens as ended; a running one is not ended", async () => {
  const over = await makeEvent("over", { status: "PUBLISHED", start: -3, end: -2 });
  const today = await makeEvent("today", { status: "PUBLISHED", start: -1, end: 0 });
  const overBody = (await (await fetch(`${baseUrl}/api/public/events/${over.id}`)).json()) as { ended: boolean };
  const todayBody = (await (await fetch(`${baseUrl}/api/public/events/${today.id}`)).json()) as { ended: boolean };
  assert.equal(overBody.ended, true);
  assert.equal(todayBody.ended, false, "an event is still on during its last day");
});

test("drafts and archived events still 404 even when their dates are over", async () => {
  const draft = await makeEvent("draft", { status: "PUBLISHED", start: -3, end: -2 });
  await prisma.event.update({ where: { id: draft.id }, data: { status: "DRAFT" } });
  assert.equal((await fetch(`${baseUrl}/api/public/events/${draft.id}`)).status, 404);
  await prisma.event.update({ where: { id: draft.id }, data: { status: "COMPLETED", archivedAt: new Date() } });
  assert.equal((await fetch(`${baseUrl}/api/public/events/${draft.id}`)).status, 404);
});

test("discovery lists upcoming events by default and ended events under when=past", async () => {
  const upcoming = await makeEvent("upcoming", { status: "PUBLISHED", start: 10, end: 11 });
  const ended = await makeEvent("ended", { status: "PUBLISHED", start: -6, end: -5 });
  const completed = await makeEvent("completed-list", { status: "COMPLETED", start: -9, end: -8 });

  const upcomingIds = ((await (await fetch(`${baseUrl}/api/public/events?city=EndedCity${ts}&limit=50`)).json()) as { events: Array<{ id: string }> }).events.map((e) => e.id);
  assert.ok(upcomingIds.includes(upcoming.id));
  assert.ok(!upcomingIds.includes(ended.id), "an ended event is not 'upcoming'");
  assert.ok(!upcomingIds.includes(completed.id));

  const pastRes = await fetch(`${baseUrl}/api/public/events?city=EndedCity${ts}&when=past&limit=50`);
  assert.equal(pastRes.status, 200, await pastRes.clone().text());
  const pastIds = ((await pastRes.json()) as { events: Array<{ id: string }> }).events.map((e) => e.id);
  assert.ok(pastIds.includes(ended.id));
  assert.ok(pastIds.includes(completed.id));
  assert.ok(!pastIds.includes(upcoming.id));
  assert.ok(pastIds.indexOf(ended.id) < pastIds.indexOf(completed.id), "most recent first");
});

test("the ticket list for an ended event is empty and says so, instead of 404", async () => {
  const done = await makeEvent("tickets-ended", { status: "COMPLETED", start: -4, end: -3 });
  const res = await fetch(`${baseUrl}/api/public/events/${done.id}/tickets`);
  assert.equal(res.status, 200, await res.clone().text());
  const body = (await res.json()) as { ticketTypes: unknown[]; ended?: boolean };
  assert.deepEqual(body.ticketTypes, []);
  assert.equal(body.ended, true);
});

test("tickets cannot be reserved for an ended event, even if the event was never marked COMPLETED", async () => {
  const over = await makeEvent("reserve-over", { status: "PUBLISHED", start: -3, end: -2 });
  const open = await makeEvent("reserve-open", { status: "PUBLISHED", start: 5, end: 6 });
  const { token, email } = await visitorToken();
  const reserve = (event: { id: string; ticketTypeId: string }) => fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ eventTicketTypeId: event.ticketTypeId, attendeeName: "Ended Visitor", attendeeEmail: email, quantity: 1 }),
  });

  const blocked = await reserve(over);
  const blockedBody = await blocked.json();
  assert.equal(blocked.status, 409, JSON.stringify(blockedBody));
  assert.match(blockedBody.error, /has ended/);

  const allowed = await reserve(open);
  assert.equal(allowed.status, 201, await allowed.clone().text());
});

test("registration closes when the event has ended", async () => {
  const over = await makeEvent("register-over", { status: "PUBLISHED", start: -3, end: -2, modules: ["REGISTRATION"] });
  const visitorRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `ended-reg-${ts}` },
    body: JSON.stringify({ email: `late-${ts}@example.com`, password: "ValidPassword!123", fullName: "Late Visitor", userType: "visitor", acceptedTerms: true }),
  });
  assert.equal(visitorRes.status, 201);
  const { token } = (await visitorRes.json()) as { token: string };
  const res = await fetch(`${baseUrl}/api/registrations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ eventId: over.id, fullName: "Late Visitor", email: `late-${ts}@example.com`, consentAccepted: true }),
  });
  const body = await res.json();
  assert.equal(res.status, 409, JSON.stringify(body));
  assert.match(body.error, /has ended/);
});
