import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const json = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function createStandalone(token: string, title: string) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: json(token),
    body: JSON.stringify({
      eventType: "CONFERENCE",
      title,
      description: "A one day conference",
      startDate: new Date(Date.now() + 86400000 * 10).toISOString().slice(0, 10),
      endDate: new Date(Date.now() + 86400000 * 10).toISOString().slice(0, 10),
      venue: "Hall A",
      city: "Pune",
    }),
  });
  const body = (await res.json()) as { event?: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  return body.event!.id;
}

test("duplicating a standalone event copies setup but no dates, sales or sale windows", async () => {
  const owner = await bootstrapOrganizer(baseUrl, `dup-owner-${ts}`, ts);
  organizerIds.push(owner.organizerId);
  await setSubscription(owner.organizerId, "enterprise", "active");
  const sourceId = await createStandalone(owner.token, "Dup Source");
  const active = await prisma.eventTicketType.create({
    data: { eventId: sourceId, name: "General", price: 499, capacity: 50, saleStartsAt: new Date(), saleEndsAt: new Date(Date.now() + 86400000) },
  });
  await prisma.eventTicketType.create({
    data: { eventId: sourceId, name: "Old", price: 100, capacity: 10, status: "ARCHIVED" },
  });

  const res = await fetch(`${baseUrl}/api/events/${sourceId}/duplicate`, { method: "POST", headers: json(owner.token) });
  const body = (await res.json()) as { event: { id: string; title: string; status: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(body.event.title, "Dup Source (copy)");
  assert.equal(body.event.status, "DRAFT");
  assert.notEqual(body.event.id, sourceId);

  const copy = await prisma.event.findUniqueOrThrow({ where: { id: body.event.id }, include: { ticketTypes: true } });
  assert.equal(copy.startDate, null, "dates must be chosen again");
  assert.equal(copy.endDate, null);
  assert.equal(copy.description, "A one day conference");
  assert.equal(copy.ticketTypes.length, 1, "archived ticket types are not copied");
  assert.equal(copy.ticketTypes[0].name, "General");
  assert.equal(copy.ticketTypes[0].capacity, active.capacity);
  assert.equal(copy.ticketTypes[0].saleStartsAt, null);
  assert.equal(copy.ticketTypes[0].saleEndsAt, null);
  assert.equal(await prisma.eventTicket.count({ where: { eventTicketTypeId: copy.ticketTypes[0].id } }), 0);

  const audit = await prisma.auditLog.findFirst({ where: { entityId: body.event.id, action: "event.duplicated" } });
  assert.ok(audit, "duplication is audited");
});

test("another organizer cannot duplicate the event and nothing is created", async () => {
  const owner = await bootstrapOrganizer(baseUrl, `dup-a-${ts}`, ts);
  organizerIds.push(owner.organizerId);
  const other = await bootstrapOrganizer(baseUrl, `dup-b-${ts}`, ts);
  organizerIds.push(other.organizerId);
  const sourceId = await createStandalone(owner.token, "Private Source");
  const before = await prisma.event.count();
  const res = await fetch(`${baseUrl}/api/events/${sourceId}/duplicate`, { method: "POST", headers: json(other.token) });
  assert.equal(res.status, 404);
  assert.equal(await prisma.event.count(), before);
});

test("exhibitions are refused and anonymous callers are rejected", async () => {
  const owner = await bootstrapOrganizer(baseUrl, `dup-ex-${ts}`, ts);
  organizerIds.push(owner.organizerId);
  const ex = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId }, select: { eventId: true } });
  const refused = await fetch(`${baseUrl}/api/events/${ex.eventId}/duplicate`, { method: "POST", headers: json(owner.token) });
  assert.equal(refused.status, 400);
  const anon = await fetch(`${baseUrl}/api/events/${ex.eventId}/duplicate`, { method: "POST" });
  assert.equal(anon.status, 401);
});

test("the plan limit still applies to a duplicate", async () => {
  const owner = await bootstrapOrganizer(baseUrl, `dup-lim-${ts}`, ts);
  organizerIds.push(owner.organizerId);
  const sourceId = await createStandalone(owner.token, "Limit Source");
  await setSubscription(owner.organizerId, "free", "expired");
  const res = await fetch(`${baseUrl}/api/events/${sourceId}/duplicate`, { method: "POST", headers: json(owner.token) });
  assert.ok([402, 403, 409].includes(res.status), `expected a plan block, got ${res.status}`);
});
