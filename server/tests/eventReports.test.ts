import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/** A visitor reporting an event: lands in the admin support queue once, only for public events. */
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    await prisma.supportTicket.deleteMany({ where: { kind: "event_report", requesterUserId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: eventIds }, action: "eventReport.created" } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("eventReports cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string, key = "x") => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `report:${key}:${Math.random()}` });

async function visitor() {
  const email = `report-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `report-signup:${ts}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: "Report Visitor", userType: "visitor" }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  userIds.push(body.user.id);
  return body;
}

test("reporting an event creates one open admin ticket per person and event", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "report-org", ts);
  organizerIds.push(organizer.organizerId);
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(organizer.token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Report me ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const { event } = await created.json() as { event: { id: string } };
  eventIds.push(event.id);
  const { token } = await visitor();
  const report = (body: unknown, t = token) => fetch(`${baseUrl}/api/event-reports`, { method: "POST", headers: auth(t), body: JSON.stringify(body) });

  // Not signed in.
  assert.equal((await fetch(`${baseUrl}/api/event-reports`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401);
  // A draft event cannot be seen by the public, so it cannot be reported either.
  assert.equal((await report({ eventId: event.id, reason: "scam" })).status, 404);

  await prisma.event.update({ where: { id: event.id }, data: { status: "PUBLISHED" } });
  assert.equal((await report({ eventId: event.id, reason: "bogus" })).status, 400);

  const first = await report({ eventId: event.id, reason: "scam", details: "Asks for money by UPI first" });
  assert.equal(first.status, 201);
  const again = await report({ eventId: event.id, reason: "scam" });
  assert.equal(again.status, 200);
  assert.equal(((await again.json()) as { duplicate: boolean }).duplicate, true);

  const tickets = await prisma.supportTicket.findMany({ where: { kind: "event_report", source: { startsWith: `event-report:${event.id}:` } }, include: { messages: true } });
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].priority, "high");
  assert.match(tickets[0].messages[0].body, /UPI first/);
});
