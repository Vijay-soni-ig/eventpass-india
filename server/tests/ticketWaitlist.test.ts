import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { runWaitlistTick } from "../src/lib/ticketWaitlist";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/** Waitlist for a sold-out ticket type: join only when sold out, one notice per freed ticket, first come first told. */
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
    await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE 'waitlist-spot:%' AND entity_id = ANY(${eventIds}::text[]))`;
    await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE 'waitlist-spot:%' AND entity_id = ANY(${eventIds}::text[])`;
    await prisma.eventTicketWaitlist.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("ticketWaitlist cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `waitlist:${Math.random()}` });

async function visitor(label: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `waitlist-signup:${label}:${ts}` },
    body: JSON.stringify({ email: `waitlist-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `Waitlist ${label}`, userType: "visitor" }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  userIds.push(body.user.id);
  return { token: body.token, userId: body.user.id };
}

const intentsFor = (eventId: string, userId: string) =>
  prisma.$queryRaw<{ id: string }[]>`SELECT id FROM notification_intents WHERE idempotency_key LIKE 'waitlist-spot:%' AND entity_id = ${eventId} AND payload->>'userId' = ${userId}`;

test("waitlist: only when sold out, told once each as tickets free up, oldest first", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "waitlist-org", ts);
  organizerIds.push(organizer.organizerId);
  const created = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(organizer.token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Waitlist ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const { event } = await created.json() as { event: { id: string } };
  eventIds.push(event.id);
  await prisma.event.update({ where: { id: event.id }, data: { status: "PUBLISHED" } });
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: event.id, moduleType: "TICKETING" } },
    create: { eventId: event.id, moduleType: "TICKETING", enabled: true },
    update: { enabled: true },
  });
  const type = await prisma.eventTicketType.create({ data: { eventId: event.id, name: "General", capacity: 1, maxPerOrder: 1, price: 100, status: "ACTIVE" } });

  const holder = await visitor("holder");
  const first = await visitor("first");
  const second = await visitor("second");
  const join = (token: string) => fetch(`${baseUrl}/api/event-ticket-waitlist`, { method: "POST", headers: auth(token), body: JSON.stringify({ eventTicketTypeId: type.id }) });

  // Tickets are still available: no waitlist.
  assert.equal((await join(first.token)).status, 409);
  assert.equal((await fetch(`${baseUrl}/api/event-ticket-waitlist`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status, 401);

  // The only ticket gets held, so the type is sold out.
  const hold = await prisma.eventTicketReservation.create({
    data: { eventTicketTypeId: type.id, eventId: event.id, userId: holder.userId, attendeeName: "Holder", attendeeEmail: "holder@example.com", quantity: 1, unitPrice: 100, status: "ACTIVE", expiresAt: new Date(Date.now() + 10 * 60_000) },
  });
  assert.equal((await join(first.token)).status, 201);
  assert.equal((await join(first.token)).status, 201); // joining twice is harmless
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await join(second.token)).status, 201);
  assert.equal(await prisma.eventTicketWaitlist.count({ where: { eventTicketTypeId: type.id } }), 2);

  // Still sold out: nobody is told.
  await runWaitlistTick();
  assert.equal((await intentsFor(event.id, first.userId)).length, 0);

  // The hold is released: exactly one free ticket, so only the first in line is told, once.
  await prisma.eventTicketReservation.update({ where: { id: hold.id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
  await runWaitlistTick();
  await runWaitlistTick();
  assert.equal((await intentsFor(event.id, first.userId)).length, 1);
  assert.equal((await intentsFor(event.id, second.userId)).length, 0);

  // Leaving works and is private to the person.
  const left = await fetch(`${baseUrl}/api/event-ticket-waitlist/${type.id}`, { method: "DELETE", headers: auth(second.token) });
  assert.equal(left.status, 204);
  const status = await fetch(`${baseUrl}/api/event-ticket-waitlist/${type.id}`, { headers: auth(second.token) });
  assert.equal(((await status.json()) as { onWaitlist: boolean }).onWaitlist, false);
});
