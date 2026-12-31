import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { localDay } from "../src/lib/eventDays";
import { buildQrPayload } from "../src/lib/eventTicketIssuance";
import { verifyEventTicketTypeMappingInvariants } from "../src/lib/eventBackfill";
import { copyExhibitionInTx } from "../src/lib/exhibitionDuplicate";
import { startTestServer } from "./helpers/testServer";
import { cleanupOrganizers } from "./helpers/entitlementFixtures";

// An organizer sells an exhibition ticket for one chosen day, or for all days (one entry each day).
const ts = Date.now();
let baseUrl = "", stop: () => Promise<void>, token = "", userId = "", organizerId = "", exhibitionId = "", eventId = "";
let day: { id: string; mirror: string }, pass: { id: string; mirror: string };

const headers = (extra: Record<string, string> = {}) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...extra });
async function call(method: string, path: string, body?: unknown, extra?: Record<string, string>) {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: headers(extra), body: body === undefined ? undefined : JSON.stringify(body) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, body: (await res.json()) as any };
}
const dayText = (offset: number) => {
  const date = new Date(`${localDay(new Date(), "Asia/Kolkata")}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const buy = (lines: Array<{ id: string; quantity?: number }>, visitDate?: string, key: string = randomUUID()) =>
  call("POST", "/api/event-ticket-orders/checkout", {
    lines: lines.map((line) => ({ eventTicketTypeId: line.id, quantity: line.quantity ?? 1 })),
    attendeeName: "Asha", attendeeEmail: `alldays-${ts}@example.com`, ...(visitDate ? { visitDate } : {}),
  }, { "Idempotency-Key": key });
async function ticketOf(orderId: string, typeId: string) {
  const ticket = await prisma.eventTicket.findFirstOrThrow({ where: { eventTicketOrderId: orderId, eventTicketTypeId: typeId } });
  return { id: ticket.id, scan: () => call("POST", "/api/event-ticket-check-ins", { eventId, qrPayload: buildQrPayload(ticket.id, ticket.ticketCode) }) };
}
const yesterday = (ticketId: string) => prisma.eventTicketCheckIn.updateMany({ where: { eventTicketId: ticketId }, data: { scannedAt: new Date(Date.now() - 36 * 3_600_000) } });

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `alldays-${ts}` },
    body: JSON.stringify({ email: `alldays-${ts}@example.com`, password: "TestPassword123!", fullName: "All Days", userType: "exhibitor" }),
  });
  const made = await signup.json() as { token: string; user: { id: string } };
  token = made.token; userId = made.user.id;
  const created = await call("POST", "/api/exhibitions", {
    name: `All days ${ts}`, status: "live", visibility: "public", venue: "Hall 1", city: "Ahmedabad", startDate: dayText(0), endDate: dayText(2), stalls: [],
    ticketTypes: [{ name: "Day", price: 0, quantity: 100 }, { name: "Pass", price: 0, quantity: 100, allDays: true }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  exhibitionId = created.body.exhibition.id; organizerId = created.body.exhibition.organizerId; eventId = created.body.exhibition.event.id;
  for (const moduleType of ["TICKETING", "CHECK_IN"] as const) {
    await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId, moduleType } }, create: { eventId, moduleType }, update: { enabled: true } });
  }
  const types = await prisma.eventTicketType.findMany({ where: { eventId } });
  const find = (name: string) => { const type = types.find((one) => one.name === name)!; return { id: type.legacyTicketTypeId!, mirror: type.id }; };
  day = find("Day"); pass = find("Pass");
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId }, select: { id: true, paymentId: true } });
    await prisma.eventTicketCheckIn.deleteMany({ where: { eventId } });
    await prisma.eventTicket.deleteMany({ where: { eventId } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((order) => order.paymentId) } } });
    await prisma.exhibition.deleteMany({ where: { id: exhibitionId } });
    await prisma.event.deleteMany({ where: { id: eventId } });
    await cleanupOrganizers([organizerId]);
    await prisma.user.deleteMany({ where: { id: userId } });
  } finally { await stop(); }
});

test("the choice reaches the event's ticket type and the public list", async () => {
  const types = await prisma.eventTicketType.findMany({ where: { eventId }, orderBy: { name: "asc" }, select: { name: true, allDays: true } });
  assert.deepEqual(types, [{ name: "Day", allDays: false }, { name: "Pass", allDays: true }]);
  const listed = await call("GET", `/api/public/events/${eventId}/tickets`);
  assert.deepEqual(listed.body.ticketTypes.map((type: { name: string; allDays: boolean }) => [type.name, type.allDays]).sort(), [["Day", false], ["Pass", true]]);
  assert.deepEqual((await verifyEventTicketTypeMappingInvariants()).filter((one) => [day.id, pass.id].includes(one.legacyTicketTypeId)), []);
});

test("a one-day ticket still needs a day, an all-days ticket doesn't, and an order can hold both", async () => {
  const noDay = await buy([{ id: day.mirror }]);
  assert.equal(noDay.status, 400, JSON.stringify(noDay.body));
  const mixedNoDay = await buy([{ id: day.mirror }, { id: pass.mirror }]);
  assert.equal(mixedNoDay.status, 400);

  const key = randomUUID();
  const both = await buy([{ id: day.mirror }, { id: pass.mirror }], dayText(1), key);
  assert.equal(both.status, 201, JSON.stringify(both.body));
  const held = await prisma.eventTicketReservation.findMany({ where: { orderId: both.body.order.id }, select: { eventTicketTypeId: true, visitDate: true } });
  assert.equal(held.find((one) => one.eventTicketTypeId === day.mirror)!.visitDate?.toISOString().slice(0, 10), dayText(1));
  assert.equal(held.find((one) => one.eventTicketTypeId === pass.mirror)!.visitDate, null);

  // The same press again gives the same order; another day is another order.
  const again = await buy([{ id: day.mirror }, { id: pass.mirror }], dayText(1), key);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.equal(again.body.order.id, both.body.order.id);
  assert.equal((await buy([{ id: day.mirror }, { id: pass.mirror }], dayText(2), key)).status, 409);
});

test("at the gate an all-days ticket gets in once each day, a one-day ticket on one day", async () => {
  const order = await buy([{ id: day.mirror }, { id: pass.mirror }], dayText(0));
  const passTicket = await ticketOf(order.body.order.id, pass.mirror);
  const dayTicket = await ticketOf(order.body.order.id, day.mirror);
  assert.equal((await passTicket.scan()).status, 200);
  assert.equal((await passTicket.scan()).status, 409, "once a day");
  assert.equal((await dayTicket.scan()).status, 200);
  await yesterday(passTicket.id);
  await yesterday(dayTicket.id);
  const next = await passTicket.scan();
  assert.equal(next.status, 200, JSON.stringify(next.body));
  assert.equal((await dayTicket.scan()).status, 409);
});

test("changing the choice later leaves sold tickets as they were bought", async () => {
  const order = await buy([{ id: pass.mirror }]);
  assert.equal(order.status, 201, JSON.stringify(order.body));
  const ticket = await ticketOf(order.body.order.id, pass.mirror);
  assert.equal((await call("PUT", `/api/exhibitions/${exhibitionId}/tickets/${pass.id}`, { allDays: false })).status, 200);
  assert.equal((await buy([{ id: pass.mirror }])).status, 400, "new buyers choose a day");
  assert.equal((await ticket.scan()).status, 200);
  await yesterday(ticket.id);
  assert.equal((await ticket.scan()).status, 200);
  assert.equal((await call("PUT", `/api/exhibitions/${exhibitionId}/tickets/${pass.id}`, { allDays: true })).status, 200);
});

test("the counter sells an all-days ticket without a day", async () => {
  const sell = (id: string) => call("POST", "/api/organizer/counter-sales", { eventId, kind: "GUEST", guestReason: "GUEST", lines: [{ eventTicketTypeId: id, quantity: 1 }], attendeeName: "Guest" }, { "Idempotency-Key": randomUUID() });
  assert.equal((await sell(day.mirror)).status, 400);
  const sold = await sell(pass.mirror);
  assert.equal(sold.status, 201, JSON.stringify(sold.body));
});

test("a copy of the exhibition keeps the choice", async () => {
  const existing = await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId }, include: { ticketTypes: true, stalls: true, event: { select: { id: true, venueId: true } } } });
  const copy = await prisma.$transaction((tx) => copyExhibitionInTx(tx, existing, { ownerId: userId, name: "Copy", startDate: existing.startDate, endDate: existing.endDate, city: existing.city }));
  const types = await prisma.eventTicketType.findMany({ where: { event: { exhibition: { id: copy.id } } }, select: { name: true, allDays: true }, orderBy: { name: "asc" } });
  assert.deepEqual(types, [{ name: "Day", allDays: false }, { name: "Pass", allDays: true }]);
  const linked = await prisma.exhibition.delete({ where: { id: copy.id }, select: { eventId: true } });
  if (linked.eventId) await prisma.event.delete({ where: { id: linked.eventId } });
});

test("several stalls are added at once, numbered after the ones already there", async () => {
  const add = (body: object) => call("POST", `/api/exhibitions/${exhibitionId}/stalls`, { price: 5000, stallType: "standard", ...body });
  assert.equal((await add({ code: "S-02" })).status, 201);
  const three = await add({ quantity: 3, size: "4x4m" });
  assert.equal(three.status, 201, JSON.stringify(three.body));
  assert.deepEqual(three.body.stalls.map((stall: { code: string }) => stall.code).sort(), ["S-01", "S-03", "S-04"]);
  assert.equal((await add({ quantity: 2, code: "A-1" })).status, 400);
  assert.equal((await add({ quantity: 0 })).status, 400);
  assert.equal((await add({ quantity: 201 })).status, 400);
  const before = await prisma.stall.count({ where: { exhibitionId } });
  const tooMany = await add({ quantity: 200 });
  assert.ok(tooMany.status === 402 || tooMany.status === 403 || tooMany.status === 409, JSON.stringify(tooMany.body));
  assert.equal(await prisma.stall.count({ where: { exhibitionId } }), before, "none are added past the plan");
});
