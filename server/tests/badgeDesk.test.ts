import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { startTestServer } from "./helpers/testServer";

/** The self-service badge desk: its link prints one badge per valid ticket of its own event, and opens nothing else. */

const ts = Date.now();
const DAY = 86_400_000;
let baseUrl: string;
let stop: () => Promise<void>;
let owner = "";
let ownerId = "";
let organizerId = "";
let otherOwner = "";
let otherOrganizerId = "";
let visitor: { token: string; userId: string };

async function call<T = Record<string, unknown>>(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(`${baseUrl}/api${path}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T, text };
}
type Refused = { error: { code: string } };

async function makeEvent(label: string, startDate = new Date(Date.now() + DAY)) {
  const event = await prisma.event.create({
    data: {
      organizerId, ownerId, eventType: "CONFERENCE", title: `Desk ${label} ${ts}`, status: "PUBLISHED", visibility: "public", timezone: "Asia/Kolkata", startDate, endDate: startDate,
      moduleEnablements: { create: [{ moduleType: "TICKETING", enabled: true }, { moduleType: "CHECK_IN", enabled: true }] },
      ticketTypes: { create: { name: "Entry", capacity: 100, price: 0, maxPerOrder: 4 } },
    },
    include: { ticketTypes: true },
  });
  return { eventId: event.id, typeId: event.ticketTypes[0].id };
}
async function buy(typeId: string) {
  const bought = await call<{ order: { id: string } }>(visitor.token, "POST", "/event-ticket-orders/checkout", { attendeeName: "Asha Desk", attendeeEmail: `desk-visitor-${ts}@example.com`, lines: [{ eventTicketTypeId: typeId, quantity: 1 }] }, { "Idempotency-Key": crypto.randomUUID() });
  assert.equal(bought.status, 201, bought.text);
  const ticket = await prisma.eventTicket.findFirstOrThrow({ where: { eventTicketOrderId: bought.body.order.id } });
  const { buildQrPayload } = await import("../src/lib/eventTicketIssuance");
  return { id: ticket.id, qr: buildQrPayload(ticket.id, ticket.ticketCode) };
}
const addDesk = (eventId: string, name = "Gate 1") => call<{ desk: { id: string }; token: string }>(owner, "POST", `/organizer/badge-desks/${eventId}`, { name });
const print = (token: string, qrPayload: string) => call<{ name: string; pdf: string } & Refused>(null, "POST", "/badge-desk/print", { token, qrPayload });

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  ({ token: owner, organizerId, userId: ownerId } = await bootstrapOrganizer(baseUrl, "badge-desk", ts));
  ({ token: otherOwner, organizerId: otherOrganizerId } = await bootstrapOrganizer(baseUrl, "badge-desk-other", ts));
  await setSubscription(organizerId, "enterprise", "active");
  visitor = await signupUser(baseUrl, `desk-visitor-${ts}@example.com`, "Desk Visitor", "visitor");
});

after(async () => {
  await cleanupOrganizers([organizerId, otherOrganizerId]);
  await prisma.user.deleteMany({ where: { id: visitor.userId } });
  await stop();
  await prisma.$disconnect();
});

test("a visitor prints a badge without staff, once, and stays not checked in", async () => {
  const { eventId, typeId } = await makeEvent("print");
  const { body } = await addDesk(eventId);
  const second = await addDesk(eventId, "Gate 2");
  const open = await call<{ desk: string; event: string }>(null, "POST", "/badge-desk/open", { token: body.token });
  assert.deepEqual(open.body, { desk: "Gate 1", event: `Desk print ${ts}` });

  const ticket = await buy(typeId);
  // Both desks at the same moment: one badge comes out.
  const tries = await Promise.all([body.token, second.body.token, body.token].map((token) => print(token, ticket.qr)));
  const done = tries.filter((one) => one.status === 200);
  assert.equal(done.length, 1);
  assert.equal(done[0].body.name, "Asha Desk");
  assert.equal(Buffer.from(done[0].body.pdf, "base64").subarray(0, 4).toString(), "%PDF");
  for (const refused of tries.filter((one) => one.status !== 200)) assert.equal(refused.body.error.code, "PRINTED");
  assert.equal((await prisma.eventTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status, "ACTIVE");

  const list = await call<{ desks: Array<{ name: string; printed: number; lastSeenAt: string }> }>(owner, "GET", `/organizer/badge-desks/${eventId}`);
  assert.equal(list.body.desks.reduce((sum, desk) => sum + desk.printed, 0), 1);
  assert.ok(list.body.desks[0].lastSeenAt);
  assert.doesNotMatch(list.text, /token/i);
});

test("other codes, other events and cancelled tickets give no badge and no name", async () => {
  const here = await makeEvent("here");
  const there = await makeEvent("there");
  const { body: { token } } = await addDesk(here.eventId);
  const other = await print(token, (await buy(there.typeId)).qr);
  assert.equal(other.body.error.code, "OTHER_EVENT");
  assert.doesNotMatch(other.text, /Asha/);
  assert.equal((await print(token, "https://example.com/some-page")).body.error.code, "NOT_A_TICKET");
  const ticket = await buy(here.typeId);
  const [prefix, code] = ticket.qr.split(".");
  assert.equal((await print(token, `${prefix}.${code}.made-up-secret`)).body.error.code, "NOT_A_TICKET");
  await prisma.eventTicket.update({ where: { id: ticket.id }, data: { status: "CANCELLED", cancelledAt: new Date() } });
  assert.equal((await print(token, ticket.qr)).body.error.code, "NOT_VALID");
  assert.equal(await prisma.eventBadgePrint.count({ where: { eventTicket: { eventId: here.eventId } } }), 0);
});

test("a desk stops when it is removed, when check-in is off and after the last day", async () => {
  const { eventId, typeId } = await makeEvent("stop");
  const { body: { token, desk } } = await addDesk(eventId);
  const ticket = await buy(typeId);
  const checkIn = { eventId_moduleType: { eventId, moduleType: "CHECK_IN" as const } };
  await prisma.eventModuleEnablement.update({ where: checkIn, data: { enabled: false } });
  assert.equal((await print(token, ticket.qr)).body.error.code, "DESK_OFF");
  assert.equal((await addDesk(eventId)).status, 409);
  await prisma.eventModuleEnablement.update({ where: checkIn, data: { enabled: true } });
  await prisma.event.update({ where: { id: eventId }, data: { startDate: new Date(Date.now() - 3 * DAY), endDate: new Date(Date.now() - 2 * DAY) } });
  assert.equal((await print(token, ticket.qr)).body.error.code, "DESK_OFF");
  await prisma.event.update({ where: { id: eventId }, data: { startDate: new Date(), endDate: new Date(Date.now() + DAY) } });
  assert.equal((await print(token, ticket.qr)).status, 200);
  assert.equal((await call(owner, "DELETE", `/organizer/badge-desks/${eventId}/${desk.id}`)).status, 204);
  assert.equal((await call(null, "POST", "/badge-desk/open", { token })).status, 404);
  // The badge stays counted: another desk doesn't print a second one.
  assert.equal((await print((await addDesk(eventId)).body.token, ticket.qr)).body.error.code, "PRINTED");
});

test("only the event's own organizer sees, adds and removes desks", async () => {
  const { eventId } = await makeEvent("mine");
  const { body: { desk } } = await addDesk(eventId);
  assert.equal((await call(otherOwner, "GET", `/organizer/badge-desks/${eventId}`)).status, 404);
  assert.equal((await call(otherOwner, "POST", `/organizer/badge-desks/${eventId}`, { name: "Mine" })).status, 404);
  assert.equal((await call(otherOwner, "DELETE", `/organizer/badge-desks/${eventId}/${desk.id}`)).status, 404);
  assert.equal((await call(visitor.token, "GET", `/organizer/badge-desks/${eventId}`)).status, 403);
  assert.equal((await call(owner, "POST", `/organizer/badge-desks/${eventId}`, { name: "  " })).status, 400);
});
