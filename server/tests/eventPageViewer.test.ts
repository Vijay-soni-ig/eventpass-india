import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

// What the public event page needs to adapt to its viewer and stage: a holder's tickets for this
// one event (/api/event-tickets/mine?eventId=), and when sales open while nothing is on sale yet.
const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const userIds: string[] = [];
const eventIds: string[] = [];
let organizerToken: string;
let holderToken: string;
let holderUserId: string;

async function signup(label: string, userType: "visitor" | "exhibitor") {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `page-viewer-${label}` },
    body: JSON.stringify({ email: `pageviewer-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `PageViewer ${label}`, userType }),
  }).then((r) => r.json());
  userIds.push(res.user.id);
  return { token: res.token as string, userId: res.user.id as string };
}

async function call(token: string | null, path: string) {
  const res = await fetch(`${baseUrl}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  organizerToken = (await signup("organizer", "exhibitor")).token;
  const holder = await signup("holder", "visitor");
  holderToken = holder.token;
  holderUserId = holder.userId;
  const boot = await fetch(`${baseUrl}/api/exhibitions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ name: `PageViewer bootstrap ${ts}`, status: "draft", visibility: "public", ticketTypes: [], stalls: [] }),
  });
  assert.equal(boot.status, 201, await boot.text());
});

after(async () => {
  try {
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventModuleEnablement.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.exhibition.deleteMany({ where: { ownerId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } finally {
    await stop();
  }
});

async function publishedEvent(title: string) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` },
    body: JSON.stringify({ eventType: "CONFERENCE", title: `${title} ${ts}`, status: "DRAFT", visibility: "public" }),
  });
  const body = await res.json() as { event: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  const id = body.event.id;
  eventIds.push(id);
  await prisma.event.update({ where: { id }, data: { status: "PUBLISHED", startDate: new Date(Date.now() + 20 * 86400000), endDate: new Date(Date.now() + 21 * 86400000), venue: "Hall", city: "Pune" } });
  await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId: id, moduleType: "TICKETING" } }, create: { eventId: id, moduleType: "TICKETING", enabled: true }, update: { enabled: true } });
  return id;
}

async function issueFreeTicket(eventId: string, code: string) {
  const type = await prisma.eventTicketType.create({ data: { eventId, name: `Pass ${code}`, price: 0, currency: "INR", capacity: 5, maxPerOrder: 2, status: "ACTIVE" } });
  const reservation = await prisma.eventTicketReservation.create({
    data: { eventId, eventTicketTypeId: type.id, userId: holderUserId, attendeeName: "Holder", attendeeEmail: `pageviewer-holder-${ts}@example.com`, quantity: 1, unitPrice: 0, currency: "INR", status: "ACTIVE", expiresAt: new Date(Date.now() + 600000) },
  });
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({ data: { amount: 0, baseAmount: 0, organizerAmount: 0, currency: "INR", provider: "test", status: "paid", pricingVersionId: pricingVersion.id } });
  const order = await prisma.eventTicketOrder.create({
    data: { eventId, reservations: { connect: { id: reservation.id } }, userId: holderUserId, paymentId: payment.id, quantity: 1, unitPrice: 0, subtotal: 0, totalAmount: 0, currency: "INR", status: "PAID" },
  });
  return prisma.eventTicket.create({
    data: { eventId, eventTicketOrderId: order.id, eventTicketTypeId: type.id, userId: holderUserId, attendeeName: "Holder", attendeeEmail: `pageviewer-holder-${ts}@example.com`, ticketCode: `PV-${code}-${ts}`, qrTokenHash: `pv-qr-${code}-${ts}`, status: "ACTIVE" },
  });
}

test("a holder can list only their tickets for one event", async () => {
  const first = await publishedEvent("PageViewer first");
  const second = await publishedEvent("PageViewer second");
  const ticketA = await issueFreeTicket(first, "a");
  await issueFreeTicket(second, "b");

  const all = await call(holderToken, "/api/event-tickets/mine");
  assert.equal(all.status, 200);
  assert.equal(all.body.tickets.length, 2);

  const one = await call(holderToken, `/api/event-tickets/mine?eventId=${first}`);
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.deepEqual(one.body.tickets.map((t: { id: string }) => t.id), [ticketA.id]);

  // Not signed in: refused, as before.
  assert.equal((await call(null, `/api/event-tickets/mine?eventId=${first}`)).status, 401);
});

test("the public ticket list says when sales open while nothing is on sale yet", async () => {
  const id = await publishedEvent("PageViewer soon");
  const opens = new Date(Date.now() + 3 * 86400000);
  const later = new Date(Date.now() + 5 * 86400000);
  await prisma.eventTicketType.create({ data: { eventId: id, name: "Early", price: 100, currency: "INR", capacity: 10, maxPerOrder: 2, status: "ACTIVE", saleStartsAt: opens } });
  await prisma.eventTicketType.create({ data: { eventId: id, name: "Late", price: 200, currency: "INR", capacity: 10, maxPerOrder: 2, status: "ACTIVE", saleStartsAt: later } });

  const before = await call(null, `/api/public/events/${id}/tickets`);
  assert.equal(before.status, 200, JSON.stringify(before.body));
  assert.equal(before.body.ticketTypes.length, 0, "nothing is listed before its sale starts");
  assert.equal(new Date(before.body.nextSaleStartsAt).getTime(), opens.getTime());

  // Once a sale has started, the next one still ahead is reported (or none).
  await prisma.eventTicketType.updateMany({ where: { eventId: id, name: "Early" }, data: { saleStartsAt: new Date(Date.now() - 1000) } });
  const after = await call(null, `/api/public/events/${id}/tickets`);
  assert.equal(after.body.ticketTypes.length, 1);
  assert.equal(new Date(after.body.nextSaleStartsAt).getTime(), later.getTime());
});
