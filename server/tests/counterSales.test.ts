import assert from "node:assert/strict";
import { openDoors } from "./helpers/phase21bFixtures";
import { after, before, test } from "node:test";
import { hashEmailCode } from "../src/lib/emailLoginCode";
import { runEventReminderTick } from "../src/lib/eventReminders";
import { prisma } from "../src/lib/prisma";
import { counterTicketHolder, isUndeliverableEmail } from "../src/lib/counterHolder";
import { undoCounterSale } from "../src/lib/counterSales";
import { localDayRange } from "../src/lib/eventDays";
import { hashResetToken } from "../src/lib/passwordReset";
import { countEventAttendees } from "../src/lib/entitlementService";
import { buildQrPayload } from "../src/lib/eventTicketIssuance";
import { bootstrapOrganizer, cleanupOrganizers, setSubscription } from "./helpers/entitlementFixtures";
import { startTestServer } from "./helpers/testServer";

/** Selling at the counter, guest tickets, taking them back, and the hall on show day. */

const ts = Date.now();
const mail = (who: string) => `counter-${who}-${ts}@example.com`;
const DAY = 86_400_000;
const dayFrom = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

let baseUrl: string;
let stop: () => Promise<void>;
interface Person { token: string; id: string }
let owner: Person & { organizerId: string; firstExhibitionId: string };
let other: Person & { organizerId: string };
const team: Record<string, Person> = {};
let buyer: Person;
let show = "";
let gold = "";
let entry = "";

const COUNTER = "/api/organizer/counter-sales";
const SCAN = "/api/event-ticket-check-ins";

interface Ticket { id: string; code: string; status: string; typeName: string; seatLabel: string | null; qrImage: string | null }
interface Sale { id: string; kind: string; method: string | null; reference: string | null; guestReason: string | null; note: string | null; total: number; returned: number; paymentId: string | null; attendeeName: string; attendeeEmail: string | null; visitDate: string | null; canUndo: boolean; undoUntil: string | null; orderRef: string; tickets: Ticket[] }
type Book = { seeAll: boolean; total: number; sales: Array<{ id: string; total: number; returned: number; quantity: number; live: number; attendeeName: string; seats: string | null; types: string }>; totals: Array<{ sellerId: string; kind: string; method: string | null; tickets: number; taken: number; returned: number }> };

const raw = (method: string, url: string, body?: unknown, token = owner.token, extra: Record<string, string> = {}) =>
  fetch(`${baseUrl}${url}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

async function call<T = { error?: string; code?: string }>(method: string, url: string, status: number, body?: unknown, token = owner.token, extra: Record<string, string> = {}): Promise<T> {
  const res = await raw(method, url, body, token, extra);
  const text = await res.text();
  assert.equal(res.status, status, `${method} ${url}: ${text}`);
  return (text ? JSON.parse(text) : {}) as T;
}

const paid = (eventId: string, type: string, extra: Record<string, unknown> = {}, line: Record<string, unknown> = {}) =>
  ({ eventId, kind: "SALE", method: "CASH", attendeeName: "Walk In", lines: [{ eventTicketTypeId: type, quantity: 1, unitPrice: 500, ...line }], ...extra });
const guest = (eventId: string, type: string, extra: Record<string, unknown> = {}, line: Record<string, unknown> = {}) =>
  ({ eventId, kind: "GUEST", guestReason: "SPONSOR", attendeeName: "Guest Person", lines: [{ eventTicketTypeId: type, quantity: 1, ...line }], ...extra });
const sell = async (body: unknown, token = owner.token, key: string = crypto.randomUUID()) => (await call<{ sale: Sale }>("POST", COUNTER, 201, body, token, { "Idempotency-Key": key })).sale;
const refuse = async (status: number, code: string | null, body: unknown, token = owner.token, key: string = crypto.randomUUID()) => {
  const answer = await call("POST", COUNTER, status, body, token, { "Idempotency-Key": key });
  if (code) assert.equal(answer.code, code, answer.error);
  return answer;
};
const undo = (sale: Sale, status = 200, ticketId?: string, token = owner.token) => call<{ returned: number; sale: Sale; code?: string }>("POST", `${COUNTER}/${sale.id}/undo`, status, ticketId ? { ticketId } : {}, token);

async function signup(who: string): Promise<Person> {
  const res = await fetch(`${baseUrl}/api/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": mail(who) }, body: JSON.stringify({ email: mail(who), password: "TestPassword123!", fullName: `Counter ${who}`, userType: "visitor" }) });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  return { token: body.token, id: body.user.id };
}

async function member(who: string, role: "admin" | "operations" | "finance" | "scanner") {
  team[who] = await signup(who);
  await prisma.organizerMembership.create({ data: { organizerId: owner.organizerId, userId: team[who].id, invitedEmail: mail(who), role, status: "active" } });
}

async function makeEvent(options: { start?: number; end?: number; token?: string; title?: string } = {}) {
  const { start = 20, end = start } = options;
  const { event } = await call<{ event: { id: string } }>("POST", "/api/events", 201, { eventType: "CONFERENCE", title: options.title ?? `Counter show ${ts}`, startDate: dayFrom(Math.max(start, 0)), endDate: dayFrom(Math.max(end, 0)), venue: "Town Hall", city: "Ahmedabad", visibility: "public" }, options.token);
  await prisma.event.update({ where: { id: event.id }, data: { status: "PUBLISHED", timezone: "Asia/Kolkata", startDate: new Date(`${dayFrom(start)}T00:00:00Z`), endDate: new Date(`${dayFrom(end)}T00:00:00Z`) } });
  for (const moduleType of ["TICKETING", "CHECK_IN"] as const) await prisma.eventModuleEnablement.upsert({ where: { eventId_moduleType: { eventId: event.id, moduleType } }, create: { eventId: event.id, moduleType, enabled: true }, update: { enabled: true } });
  return event.id;
}
const makeType = async (eventId: string, name: string, price = 500, capacity = 10, extra: Record<string, unknown> = {}) => (await prisma.eventTicketType.create({ data: { eventId, name, capacity, maxPerOrder: 4, price, status: "ACTIVE", ...extra } })).id;
const makeSeats = (type: string, section: string, row: string, count: number, extra: Record<string, unknown> = {}) => call("POST", `/api/organizer/event-tickets/${type}/seats/generate`, 201, { section, rows: [{ row, count }], ...extra });
const seat = (eventId: string, row: string, number: number) => prisma.eventSeat.findFirstOrThrow({ where: { eventId, row, number: String(number) } });
const block = (type: string, seatIds: string[], blocked = true) => call("POST", `/api/organizer/event-tickets/${type}/seats/block`, 200, { seatIds, blocked });
const capacityOf = async (type: string) => (await prisma.eventTicketType.findUniqueOrThrow({ where: { id: type } })).capacity;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  owner = await bootstrapOrganizer(baseUrl, `counter-owner-${ts}`, ts).then((o) => ({ ...o, id: o.userId }));
  other = await bootstrapOrganizer(baseUrl, `counter-other-${ts}`, ts).then((o) => ({ ...o, id: o.userId }));
  await setSubscription(owner.organizerId, "enterprise", "active");
  await setSubscription(other.organizerId, "enterprise", "active");
  await member("seller", "operations");
  await member("seller2", "operations");
  await member("finance", "finance");
  await member("scanner", "scanner");
  buyer = await signup("buyer");
  show = await makeEvent();
  gold = await makeType(show, "Gold");
  entry = await makeType(show, "Standing", 200, 60);
  await makeSeats(gold, "Stalls", "A", 10);
});

after(async () => {
  try {
    await cleanupOrganizers([owner.organizerId, other.organizerId]);
    await prisma.user.deleteMany({ where: { OR: [{ email: { startsWith: "counter-", endsWith: `-${ts}@example.com` } }, { email: { in: [`counter-${owner.organizerId}@no-email.invalid`, `counter-${other.organizerId}@no-email.invalid`] } }] } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("a seat sold for cash is paid, has a ticket, and is gone for everyone else", async () => {
  const a1 = await seat(show, "A", 1);
  const sale = await sell(paid(show, gold, { attendeeEmail: mail("cash"), attendeePhone: "9876543210", reference: "R-17", note: "front row" }, { seatIds: [a1.id], unitPrice: 450 }), team.seller.token);
  assert.equal(sale.total, 450);
  assert.equal(sale.method, "CASH");
  assert.equal(sale.reference, "R-17");
  assert.equal(sale.tickets.length, 1);
  assert.equal(sale.tickets[0].seatLabel, "Stalls, row A, seat 1");
  assert.match(sale.tickets[0].qrImage!, /^data:image\/png/);
  assert.ok(sale.canUndo && sale.undoUntil);

  const order = await prisma.eventTicketOrder.findFirstOrThrow({ where: { counterSale: { id: sale.id } }, include: { payment: true, reservations: true } });
  assert.equal(order.status, "PAID");
  assert.equal(order.source, "counter");
  assert.equal(order.payment.status, "paid");
  assert.equal(order.payment.provider, "organizer_counter");
  assert.equal(Number(order.payment.amount), 450);
  // ExhibitTix never holds this money: no fee and nothing to pay out.
  assert.equal(Number(order.payment.platformFeeAmount), 0);
  assert.equal(order.payment.collectedForOrganizerId, null);
  assert.equal((await prisma.eventSeat.findUniqueOrThrow({ where: { id: a1.id } })).ticketId, sale.tickets[0].id);

  await refuse(409, null, paid(show, gold, {}, { seatIds: [a1.id] }));
  const online = await raw("POST", "/api/event-ticket-orders/checkout", { attendeeName: "Online", attendeeEmail: mail("buyer"), lines: [{ eventTicketTypeId: gold, quantity: 1, seatIds: [a1.id] }] }, buyer.token, { "Idempotency-Key": crypto.randomUUID() });
  assert.equal(online.status, 409, await online.text());

  const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "counterSale.sold", entityId: order.id } });
  assert.equal(audit.actorUserId, team.seller.id);
  assert.equal((audit.metadata as { lines: Array<{ listPrice: number }> }).lines[0].listPrice, 500);
  // The payment page of the organizer names it.
  const list = await call<{ rows?: Array<Record<string, unknown>> }>("GET", `/api/organizer/payments/overview?q=${sale.orderRef}`, 200);
  assert.match(JSON.stringify(list), /paid at your counter/);
});

test("the confirmation goes to the buyer, who opens the account by email and finds the ticket", async () => {
  const email = mail("cash");
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  assert.ok(user.guestSince);
  const intent = await prisma.notificationIntent.findFirst({ where: { event_type: "EVENT_TICKETS_CONFIRMED", payload: { path: ["userId"], equals: user.id } } });
  assert.ok(intent, "a confirmation is queued");

  // Knowing the address is not enough to see the tickets.
  const taken = await raw("POST", "/api/auth/signup", { email, password: "AnotherPassword123!", fullName: "Somebody", userType: "visitor" }, "", { "X-Test-Rate-Limit-Key": `signup-${email}` });
  assert.equal(taken.status, 409);
  assert.equal(((await taken.json()) as { code: string }).code, "GUEST_ACCOUNT");
  assert.equal(await prisma.passwordResetToken.count({ where: { userId: user.id } }), 1);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { email } })).passwordHash, user.passwordHash);

  // The link in the email opens it: the ticket is there, and the account is an ordinary one from then on.
  const token = crypto.randomUUID().repeat(2);
  await prisma.passwordResetToken.updateMany({ where: { userId: user.id }, data: { tokenHash: hashResetToken(token) } });
  await call("POST", "/api/auth/reset-password", 200, { token, password: "TheirPassword123!" }, "");
  const opened = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.equal(opened.guestSince, null);
  assert.ok(opened.termsAcceptedAt && opened.emailVerifiedAt);
  const login = await call<{ token: string }>("POST", "/api/auth/login", 200, { email, password: "TheirPassword123!" }, "");
  assert.equal((await call<{ tickets: unknown[] }>("GET", "/api/event-tickets/mine", 200, undefined, login.token)).tickets.length, 1);

  // A second sale to the same person goes to the same account; one to an account in use changes nothing about it.
  const again = await sell(guest(show, entry, { attendeeEmail: email.toUpperCase() }));
  assert.equal((await prisma.eventTicketOrder.findFirstOrThrow({ where: { counterSale: { id: again.id } } })).userId, user.id);
  const known = await sell(guest(show, entry, { attendeeEmail: mail("buyer"), attendeeName: "Other Name" }));
  assert.equal((await prisma.eventTicketOrder.findFirstOrThrow({ where: { counterSale: { id: known.id } } })).userId, buyer.id);
  const kept = await prisma.user.findUniqueOrThrow({ where: { id: buyer.id } });
  assert.equal(kept.fullName, "Counter buyer");
  assert.equal(kept.guestSince, null);

  // That account was opened with a password, which doesn't prove whose address it is: the ticket shows once it is confirmed.
  const ticketId = known.tickets[0].id;
  const places = ["/api/event-tickets/mine", "/api/event-ticket-orders/mine", "/api/event-ticket-reservations/mine", "/api/auth/data-export"];
  const seen = async (path: string) => JSON.stringify(await call("GET", path, 200, undefined, buyer.token)).includes(show);
  for (const path of places) assert.equal(await seen(path), false, path);
  for (const path of ["", "/pdf", "/seat"]) assert.equal((await call("GET", `/api/event-tickets/${ticketId}${path}`, 403, undefined, buyer.token)).code, "EMAIL_NOT_CONFIRMED", path);
  assert.equal((await call("POST", `/api/event-tickets/${ticketId}/transfer`, 403, { email: mail("seller") }, buyer.token)).code, "EMAIL_NOT_CONFIRMED");
  assert.equal((await call<{ hiddenUntilEmailConfirmed: number }>("GET", "/api/event-tickets/mine", 200, undefined, buyer.token)).hiddenUntilEmailConfirmed, 1, "but the page can say that one waits");
  const notice = await prisma.notificationIntent.findFirstOrThrow({ where: { event_type: "EVENT_TICKETS_CONFIRMED", payload: { path: ["userId"], equals: buyer.id } } });
  assert.match(JSON.stringify(notice.payload), /confirm this email address/);
  // Confirming another address instead would open them just the same.
  const mine = mail("mine-now");
  await prisma.emailLoginCode.create({ data: { email: mine, codeHash: hashEmailCode(mine, "123456"), expiresAt: new Date(Date.now() + 600_000) } });
  const move = { newEmail: mine, password: "TestPassword123!" };
  assert.equal((await call("POST", "/api/auth/change-email/send", 409, move, buyer.token)).code, "EMAIL_NOT_CONFIRMED");
  assert.equal((await call("POST", "/api/auth/change-email", 409, { ...move, code: "123456" }, buyer.token)).code, "EMAIL_NOT_CONFIRMED");
  await prisma.user.update({ where: { id: buyer.id }, data: { emailVerifiedAt: new Date() } });
  for (const path of places) assert.equal(await seen(path), true, path);
  assert.equal((await call<{ hiddenUntilEmailConfirmed: number }>("GET", "/api/event-tickets/mine", 200, undefined, buyer.token)).hiddenUntilEmailConfirmed, 0);
  await call("GET", `/api/event-tickets/${ticketId}`, 200, undefined, buyer.token);
  await prisma.user.update({ where: { id: buyer.id }, data: { emailVerifiedAt: null } });
});

test("without an email address the ticket still works, and nobody can take the shared account", async () => {
  const sale = await sell(paid(show, entry, { attendeeName: "", method: "UPI" }, { unitPrice: 200, quantity: 2 }));
  assert.equal(sale.attendeeName, "Guest");
  assert.equal(sale.attendeeEmail, null);
  assert.equal(sale.tickets.length, 2);
  const holder = await prisma.user.findFirstOrThrow({ where: { eventTicketOrders: { some: { counterSale: { id: sale.id } } } } });
  assert.ok(isUndeliverableEmail(holder.email));
  assert.equal(await prisma.notificationDelivery.count({ where: { recipient_user_id: holder.id, channel: "EMAIL", status: "DELIVERED" } }), 0);
  assert.equal((await raw("POST", "/api/auth/signup", { email: holder.email, password: "TestPassword123!", fullName: "Nobody", userType: "visitor" }, "", { "X-Test-Rate-Limit-Key": `invalid-${ts}` })).status, 400);
  await refuse(400, null, paid(show, entry, { attendeeEmail: holder.email }));
  // Asking for a sign-in code for it answers like any address, but there is no code.
  await call("POST", "/api/auth/email-code", 202, { email: holder.email }, "", { "X-Test-Rate-Limit-Key": `invalid-code-${ts}` });
  assert.equal(await prisma.emailLoginCode.count({ where: { email: holder.email } }), 0);
  // Another organizer's walk-in buyers are somebody else.
  const theirs = await prisma.$transaction((tx) => counterTicketHolder(tx, { organizerId: other.organizerId, email: null, name: "X", phone: null, passwordHash: "x" }));
  assert.notEqual(theirs.id, holder.id);

  await openDoors(show);
  const scan = await call<Record<string, unknown>>("POST", SCAN, 200, { qrPayload: buildQrPayload(sale.tickets[0].id, sale.tickets[0].code), eventId: show }, team.scanner.token);
  assert.ok(scan);
  const again = await raw("POST", SCAN, { qrPayload: buildQrPayload(sale.tickets[0].id, sale.tickets[0].code), eventId: show }, team.scanner.token);
  assert.equal(again.status, 409);
});

test("the same press twice makes one sale, and one key can't make two different ones", async () => {
  const key = crypto.randomUUID();
  const body = paid(show, entry, {}, { unitPrice: 200 });
  const answers = await Promise.all([1, 2, 3].map(() => raw("POST", COUNTER, body, owner.token, { "Idempotency-Key": key })));
  assert.deepEqual(answers.map((res) => res.status).sort(), [200, 200, 201]);
  const ids = new Set(await Promise.all(answers.map(async (res) => ((await res.json()) as { sale: Sale }).sale.id)));
  assert.equal(ids.size, 1);
  await refuse(409, "IDEMPOTENCY_KEY_REUSED", paid(show, entry, {}, { unitPrice: 100 }), owner.token, key);
  // The key is the seller's own: another seller with the same one makes their own sale.
  const theirs = await sell(body, team.seller.token, key);
  assert.ok(!ids.has(theirs.id));
  await call("POST", COUNTER, 400, body);
});

test("one seat or the last ticket goes to one of two buyers, at the counter or online", async () => {
  const event = await makeEvent();
  const seated = await makeType(event, "Seat", 0);
  const last = await makeType(event, "Last one", 0, 1);
  await makeSeats(seated, "Hall", "Z", 2);
  const [z1, z2] = [await seat(event, "Z", 1), await seat(event, "Z", 2)];
  const counter = (type: string, seatIds: string[] = [], token = owner.token) => raw("POST", COUNTER, guest(event, type, {}, { seatIds }), token, { "Idempotency-Key": crypto.randomUUID() });
  const online = (type: string, seatIds: string[] = []) => raw("POST", "/api/event-ticket-orders/checkout", { attendeeName: "Online", attendeeEmail: mail("buyer"), lines: [{ eventTicketTypeId: type, quantity: 1, ...(seatIds.length > 0 ? { seatIds } : {}) }] }, buyer.token, { "Idempotency-Key": crypto.randomUUID() });

  assert.deepEqual((await Promise.all([counter(seated, [z1.id]), counter(seated, [z1.id], team.seller.token)])).map((res) => res.status).sort(), [201, 409]);
  assert.deepEqual((await Promise.all([counter(seated, [z2.id]), online(seated, [z2.id])])).map((res) => res.status).sort(), [201, 409]);
  assert.deepEqual((await Promise.all([counter(last), online(last)])).map((res) => res.status).sort(), [201, 409]);
  assert.equal(await prisma.eventTicket.count({ where: { eventId: event, status: "ACTIVE" } }), 3);
  assert.equal((await refuse(409, "SOLD_OUT", guest(event, last))).error, "Last one tickets are sold out.");
});

test("what a sale must say, and what it may not", async () => {
  const a = await seat(show, "A", 3);
  const sale = paid(show, entry, {}, { unitPrice: 200 });
  await refuse(400, null, { ...sale, method: undefined });
  await refuse(400, null, paid(show, entry, {}, { unitPrice: undefined }));
  await refuse(400, null, paid(show, entry, {}, { unitPrice: 0 }));
  await refuse(400, null, paid(show, entry, {}, { unitPrice: -5 }));
  await refuse(400, null, paid(show, entry, {}, { unitPrice: 10.005 }));
  await refuse(400, null, paid(show, entry, {}, { quantity: 0 }));
  await refuse(400, null, paid(show, entry, {}, { quantity: 101 }));
  await refuse(400, null, { ...sale, lines: [] });
  await refuse(400, null, { ...sale, lines: [...sale.lines, ...sale.lines] });
  await refuse(400, null, { ...sale, attendeeEmail: "not an address" });
  await refuse(400, null, guest(show, entry, { guestReason: undefined }));
  await refuse(400, null, guest(show, entry, {}, { unitPrice: 5 }));
  await refuse(409, "SEATS_REQUIRED", paid(show, gold));
  await refuse(409, "SEATS_REQUIRED", paid(show, gold, {}, { quantity: 2, seatIds: [a.id] }));
  await refuse(409, "SEATS_NOT_ALLOWED", paid(show, entry, {}, { seatIds: [a.id] }));
  await refuse(400, null, paid(show, gold, {}, { quantity: 2, seatIds: [a.id, a.id] }));
  await refuse(404, "TICKET_NOT_FOUND", paid(show, crypto.randomUUID()));
  // A failed sale leaves nothing behind.
  assert.equal((await prisma.eventSeat.findUniqueOrThrow({ where: { id: a.id } })).heldByReservationId, null);
});

test("who may sell, and what each of them sees", async () => {
  const mine = await sell(paid(show, entry, {}, { unitPrice: 200 }), team.seller2.token);
  const url = `${COUNTER}?eventId=${show}`;
  // Another organizer, a visitor and the door staff find nothing.
  for (const token of [other.token, team.scanner.token]) {
    await call("GET", `${COUNTER}/setup?eventId=${show}`, 404, undefined, token);
    await call("GET", `${COUNTER}/state?eventId=${show}`, 404, undefined, token);
    await call("GET", url, 404, undefined, token);
    await call("GET", `${COUNTER}/${mine.id}`, 404, undefined, token);
    await call("GET", `${COUNTER}/${mine.id}/tickets.pdf`, 404, undefined, token);
    await call("POST", `${COUNTER}/${mine.id}/undo`, 404, {}, token);
    await refuse(404, "EVENT_NOT_FOUND", paid(show, entry, {}, { unitPrice: 200 }), token);
  }
  assert.ok([401, 403].includes((await raw("GET", url, undefined, buyer.token)).status));
  assert.equal((await raw("GET", url, undefined, "")).status, 401);

  // A seller sees and undoes only their own sales; someone who sees payments sees all of them but can't sell.
  const own = await call<Book>("GET", url, 200, undefined, team.seller2.token);
  assert.equal(own.seeAll, false);
  assert.deepEqual(own.sales.map((row) => row.id), [mine.id]);
  assert.deepEqual(own.totals.map((row) => row.sellerId), [team.seller2.id]);
  await call("GET", `${COUNTER}/${mine.id}`, 404, undefined, team.seller.token);
  await undo(mine, 404, undefined, team.seller.token);
  const all = await call<Book>("GET", url, 200, undefined, team.finance.token);
  assert.equal(all.seeAll, true);
  assert.ok(all.total > 1);
  await refuse(404, null, paid(show, entry, {}, { unitPrice: 200 }), team.finance.token);

  // Taken off the team: at once nothing.
  await prisma.organizerMembership.updateMany({ where: { userId: team.seller2.id }, data: { status: "invited" } });
  await refuse(403, null, paid(show, entry, {}, { unitPrice: 200 }), team.seller2.token);
  await prisma.organizerMembership.updateMany({ where: { userId: team.seller2.id }, data: { status: "active" } });
});

test("a seat kept off sale can be given, and goes off sale again when it comes back", async () => {
  const event = await makeEvent();
  const type = await makeType(event, "House");
  await makeSeats(type, "Hall", "H", 6);
  const [h1, h2, h3] = [await seat(event, "H", 1), await seat(event, "H", 2), await seat(event, "H", 3)];
  await block(type, [h1.id, h2.id]);
  assert.equal(await capacityOf(type), 4);
  const state = async (id: string) => prisma.eventSeat.findUniqueOrThrow({ where: { id } });

  const given = await sell(guest(event, type, {}, { quantity: 2, seatIds: [h1.id, h3.id] }));
  assert.equal(await capacityOf(type), 5);
  assert.equal((await state(h1.id)).blocked, false);
  const one = given.tickets.find((ticket) => ticket.seatLabel?.endsWith("seat 1"))!;
  await undo(given, 200, one.id);
  assert.equal((await state(h1.id)).blocked, true);
  assert.equal(await capacityOf(type), 4);
  // The other seat was on sale before, so it is on sale again.
  await undo(given);
  assert.equal((await state(h3.id)).blocked, false);

  const sold = await sell(paid(event, type, {}, { seatIds: [h2.id] }));
  assert.equal(await capacityOf(type), 5);
  assert.equal((await undo(sold)).returned, 500);
  assert.equal((await state(h2.id)).blocked, true);
  assert.equal(await capacityOf(type), 4);
  const setup = await call<{ seats: Array<{ id: string; state: string }>; ticketTypes: Array<{ remaining: number; seated: boolean }> }>("GET", `${COUNTER}/setup?eventId=${event}`, 200);
  assert.deepEqual(setup.seats.map((s) => s.state), ["blocked", "blocked", "available", "available", "available", "available"]);
  assert.deepEqual(setup.ticketTypes.map(({ remaining, seated }) => ({ remaining, seated })), [{ remaining: 4, seated: true }]);
  // A freed seat can be sold again.
  await sell(paid(event, type, {}, { seatIds: [h3.id] }));
  assert.equal((await call<{ states: string }>("GET", `${COUNTER}/state?eventId=${event}`, 200)).states, "bbtaaa");
});

test("undoing: one ticket, the rest, too late, already inside, and by whom", async () => {
  const sale = await sell(paid(show, entry, { attendeeEmail: mail("undo") }, { quantity: 3, unitPrice: 150 }), team.seller.token);
  const before = await countEventAttendees(prisma, show);
  const first = await undo(sale, 200, sale.tickets[0].id, team.seller.token);
  assert.equal(first.returned, 150);
  assert.equal(first.sale.returned, 150);
  assert.equal(first.sale.tickets.find((ticket) => ticket.id === sale.tickets[0].id)!.qrImage, null);
  assert.equal(await countEventAttendees(prisma, show), before - 1);
  await undo(sale, 409, sale.tickets[0].id, team.seller.token);
  assert.equal((await raw("POST", SCAN, { qrPayload: buildQrPayload(sale.tickets[0].id, sale.tickets[0].code), eventId: show }, team.scanner.token)).status, 409);

  await openDoors(show);
  await call("POST", SCAN, 200, { qrPayload: buildQrPayload(sale.tickets[1].id, sale.tickets[1].code), eventId: show }, team.scanner.token);
  assert.equal((await undo(sale, 409, undefined, team.seller.token)).code, "TICKET_USED");
  assert.equal((await undo(sale, 409, sale.tickets[1].id, team.seller.token)).code, "TICKET_USED");
  await undo(sale, 404, crypto.randomUUID());

  await prisma.eventCounterSale.update({ where: { id: sale.id }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });
  assert.equal((await call<{ sale: Sale }>("GET", `${COUNTER}/${sale.id}`, 200, undefined, team.seller.token)).sale.canUndo, false);
  assert.equal((await undo(sale, 403, sale.tickets[2].id, team.seller.token)).code, "UNDO_TOO_LATE");
  assert.equal((await undo(sale, 200, sale.tickets[2].id)).returned, 150);
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: sale.paymentId! } });
  assert.equal(Number(payment.refundedAmount), 300);
  assert.equal(payment.status, "partially_refunded");

  const intents = await prisma.notificationIntent.findMany({ where: { event_type: "EVENT_TICKET_TAKEN_BACK", idempotency_key: { startsWith: `counter-undo:${sale.id}:` } } });
  assert.equal(intents.length, 2);

  // Two presses undo once.
  const twice = await sell(guest(show, entry));
  const answers = await Promise.all([raw("POST", `${COUNTER}/${twice.id}/undo`, {}), raw("POST", `${COUNTER}/${twice.id}/undo`, {})]);
  assert.deepEqual(answers.map((res) => res.status).sort(), [200, 409]);
  const order = await prisma.eventTicketOrder.findFirstOrThrow({ where: { counterSale: { id: twice.id } }, include: { payment: true } });
  assert.deepEqual([order.status, order.payment.status], ["CANCELLED", "cancelled"]);
  await call("GET", `${COUNTER}/${twice.id}/tickets.pdf`, 409);
});

test("undoing and the door at the same moment: the person is inside or the ticket is gone, never both", async () => {
  await openDoors(show);
  for (let i = 0; i < 4; i += 1) {
    const sale = await sell(i % 2 ? guest(show, gold, {}, { seatIds: [(await seat(show, "A", 5 + i)).id] }) : paid(show, gold, {}, { seatIds: [(await seat(show, "A", 5 + i)).id] }));
    const [door, back] = await Promise.all([
      raw("POST", SCAN, { qrPayload: buildQrPayload(sale.tickets[0].id, sale.tickets[0].code), eventId: show }, team.scanner.token),
      raw("POST", `${COUNTER}/${sale.id}/undo`, {}),
    ]);
    assert.deepEqual([door.status, back.status].sort(), [200, 409]);
    const ticket = await prisma.eventTicket.findUniqueOrThrow({ where: { id: sale.tickets[0].id } });
    assert.equal(ticket.status === "USED", door.status === 200);
  }
});

test("a counter payment is refunded from Payments too, without a gateway", async () => {
  const sale = await sell(paid(show, entry, {}, { quantity: 2, unitPrice: 200 }));
  const { refund } = await call<{ refund: { status: string; provider: string } }>("POST", `/api/organizer/payments/${sale.paymentId}/refund`, 201, { reason: "CUSTOMER_REQUEST", idempotencyKey: crypto.randomUUID() });
  assert.deepEqual([refund.status, refund.provider], ["SUCCEEDED", "organizer_counter"]);
  const after = (await call<{ sale: Sale }>("GET", `${COUNTER}/${sale.id}`, 200)).sale;
  assert.equal(after.returned, 400);
  assert.ok(after.tickets.every((ticket) => ticket.status === "REFUNDED" && ticket.qrImage === null));
  await undo(sale, 409);
});

test("a refund that was written down but not finished is finished by trying again", async () => {
  const sale = await sell(paid(show, entry, {}, { unitPrice: 200 }));
  const idempotencyKey = crypto.randomUUID();
  await prisma.refund.create({ data: { paymentId: sale.paymentId!, amount: 200, status: "PROCESSING", reason: "CUSTOMER_REQUEST", idempotencyKey, provider: "organizer_counter", requestedByUserId: owner.id } });
  const again = () => raw("POST", `/api/organizer/payments/${sale.paymentId}/refund`, { reason: "CUSTOMER_REQUEST", idempotencyKey });
  const answers = await Promise.all([again(), again()]);
  for (const answer of answers) assert.ok(answer.ok, await answer.clone().text());
  assert.deepEqual(await prisma.refund.findMany({ where: { paymentId: sale.paymentId! }, select: { status: true } }), [{ status: "SUCCEEDED" }]);
  const after = (await call<{ sale: Sale }>("GET", `${COUNTER}/${sale.id}`, 200)).sale;
  assert.deepEqual([after.returned, after.tickets[0].status], [200, "REFUNDED"]);
});

test("the counter can't be used to fill an inbox", async () => {
  const event = await makeEvent({ title: `Many mails ${ts}` });
  const type = await makeType(event, "Pass", 100, 100);
  const email = mail("flooded");
  for (let i = 0; i < 20; i += 1) await sell(guest(event, type, { attendeeEmail: email }));
  await refuse(409, "TOO_MANY_FOR_ADDRESS", guest(event, type, { attendeeEmail: email.toUpperCase() }));
  await refuse(409, "TOO_MANY_FOR_ADDRESS", paid(event, type, { attendeeEmail: email }));
  await sell(guest(event, type));
  await sell(guest(event, type, { attendeeEmail: mail("somebody") }));
  await prisma.eventCounterSale.updateMany({ where: { eventId: event }, data: { createdAt: new Date(Date.now() - 25 * 60 * 60_000) } });
  await sell(guest(event, type, { attendeeEmail: email }));
});

test("a sale and a change of the buyer's address at the same moment: the ticket never goes along to the new address", async () => {
  for (let i = 0; i < 5; i += 1) {
    const old = await signup(`racer${i}`);
    const next = mail(`racer-new${i}`);
    await prisma.emailLoginCode.create({ data: { email: next, codeHash: hashEmailCode(next, "123456"), expiresAt: new Date(Date.now() + 600_000) } });
    const [sale, moved] = await Promise.all([
      sell(guest(show, entry, { attendeeEmail: mail(`racer${i}`) })),
      raw("POST", "/api/auth/change-email", { newEmail: next, password: "TestPassword123!", code: "123456" }, old.token),
    ]);
    const holder = (await prisma.eventTicket.findUniqueOrThrow({ where: { id: sale.tickets[0].id }, include: { user: true } })).user;
    assert.equal(holder.email, mail(`racer${i}`), `address change answered ${moved.status}`);
    assert.equal(holder.emailVerifiedAt, null);
  }
});

test("a reminder in the app doesn't give the link to join to an account with an unconfirmed address", async () => {
  const event = await makeEvent({ title: `Online ${ts}` });
  await prisma.event.update({ where: { id: event }, data: { attendanceMode: "ONLINE", onlineJoinUrl: "https://meet.example.com/secret", startTime: "10:00", startDate: new Date("2027-06-10T00:00:00Z"), endDate: new Date("2027-06-10T00:00:00Z") } });
  const type = await makeType(event, "Online");
  await signup("squatter");
  await sell(guest(event, type, { attendeeEmail: mail("squatter") }));
  await sell(guest(event, type, { attendeeEmail: mail("realbuyer") }));
  await runEventReminderTick(new Date("2027-06-09T13:00:00Z"), 500);
  const sent = await prisma.notificationIntent.findMany({ where: { entity_id: event, event_type: "EVENT_REMINDER_DAY_BEFORE" } });
  const users = await prisma.user.findMany({ where: { email: { in: [mail("squatter"), mail("realbuyer")] } } });
  const textFor = (who: string) => String((sent.find((row) => (row.payload as { userId: string }).userId === users.find((user) => user.email === mail(who))!.id)!.payload as { message: string }).message);
  assert.doesNotMatch(textFor("squatter"), /meet\.example/);
  assert.match(textFor("squatter"), /Confirm your email address/);
  assert.match(textFor("realbuyer"), /meet\.example/, "a guest account can only be opened from the address itself");
});

test("the phone number in the hall is only for those who see the bookings", async () => {
  const event = await makeEvent({ title: `Phones ${ts}` });
  const type = await makeType(event, "Hall");
  await makeSeats(type, "Stalls", "A", 2);
  const { id } = await seat(event, "A", 1);
  await sell(paid(event, type, { attendeePhone: "+919800000000" }, { seatIds: [id] }));
  const url = `${SCAN}/hall/seat?eventId=${event}&seatId=${id}`;
  type Answer = { ticket: { attendeeName: string; attendeePhone: string | null } };
  const asSeller = (await call<Answer>("GET", url, 200, undefined, team.seller.token)).ticket;
  const asScanner = (await call<Answer>("GET", url, 200, undefined, team.scanner.token)).ticket;
  assert.deepEqual([asSeller.attendeePhone, asScanner.attendeePhone], ["+919800000000", null]);
  assert.equal(asScanner.attendeeName, asSeller.attendeeName);
});

test("the counter is closed when the event is not on", async () => {
  const event = await makeEvent();
  const type = await makeType(event, "Any");
  const body = paid(event, type);
  const set = (data: Record<string, unknown>) => prisma.event.update({ where: { id: event }, data });
  const live = { status: "PUBLISHED", archivedAt: null, startDate: new Date(`${dayFrom(1)}T00:00:00Z`), endDate: new Date(`${dayFrom(1)}T00:00:00Z`) };
  for (const [change, code] of [
    [{ status: "DRAFT" }, "EVENT_NOT_PUBLISHED"], [{ status: "CANCELLED" }, "EVENT_CANCELLED"], [{ archivedAt: new Date() }, "EVENT_ARCHIVED"],
    [{ startDate: new Date(`${dayFrom(-5)}T00:00:00Z`), endDate: new Date(`${dayFrom(-3)}T00:00:00Z`) }, "EVENT_ENDED"],
  ] as const) {
    await set({ ...live, ...change });
    await refuse(409, code, body);
    assert.equal((await call<{ closed: { code: string } }>("GET", `${COUNTER}/setup?eventId=${event}`, 200)).closed.code, code);
  }
  await set(live);
  await prisma.eventModuleEnablement.updateMany({ where: { eventId: event, moduleType: "TICKETING" }, data: { enabled: false } });
  await refuse(409, "TICKETING_DISABLED", body);
  await prisma.eventModuleEnablement.updateMany({ where: { eventId: event, moduleType: "TICKETING" }, data: { enabled: true } });

  // Not on sale online (paused, sale over, more than the limit per order): the counter still sells. Capacity always holds.
  await prisma.eventTicketType.update({ where: { id: type }, data: { status: "INACTIVE", saleEndsAt: new Date(Date.now() - DAY), capacity: 6, maxPerOrder: 1 } });
  await sell(paid(event, type, {}, { quantity: 5 }));
  assert.match((await refuse(409, "SOLD_OUT", paid(event, type, {}, { quantity: 2 }))).error!, /Only 1 Any ticket left/);
  await prisma.eventTicketType.update({ where: { id: type }, data: { status: "ARCHIVED" } });
  await refuse(404, "TICKET_NOT_FOUND", body);
});

test("the plan's attendee limit holds at the counter", async () => {
  const event = await makeEvent({ token: other.token });
  await setSubscription(other.organizerId, "free", "active");
  const type = await makeType(event, "Many", 0, 5000);
  let last = 201;
  for (let i = 0; i < 12 && last === 201; i += 1) last = (await raw("POST", COUNTER, guest(event, type, {}, { quantity: 100 }), other.token, { "Idempotency-Key": crypto.randomUUID() })).status;
  assert.equal(last, 409);
  assert.equal(await countEventAttendees(prisma, event), 300);
  const full = await refuse(409, null, guest(event, type), other.token);
  assert.equal((full.error as unknown as { code: string }).code, "PLAN_LIMIT_EXCEEDED");
  await setSubscription(other.organizerId, "enterprise", "active");
});

test("an exhibition's ticket is for one of its days", async () => {
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: owner.firstExhibitionId } });
  const type = await prisma.eventTicketType.findFirstOrThrow({ where: { eventId: exhibition.eventId! } });
  const setup = await call<{ event: { asksVisitDate: boolean } }>("GET", `${COUNTER}/setup?eventId=${exhibition.eventId}`, 200);
  assert.equal(setup.event.asksVisitDate, true);
  await refuse(400, "VISIT_DATE_REQUIRED", guest(exhibition.eventId!, type.id));
  await refuse(400, "VISIT_DATE_OUT_OF_RANGE", guest(exhibition.eventId!, type.id, { visitDate: dayFrom(9) }));
  const visitDate = exhibition.startDate!.toISOString().slice(0, 10);
  assert.equal((await sell(guest(exhibition.eventId!, type.id, { visitDate }))).visitDate, visitDate);
});

test("the book adds up, searches and shows one day", async () => {
  const event = await makeEvent();
  const type = await makeType(event, "Book", 100, 100);
  const cash = await sell(paid(event, type, { attendeeName: "Asha 100%", reference: "SLIP-9" }, { quantity: 3, unitPrice: 100 }));
  await sell(paid(event, type, { method: "UPI" }, { unitPrice: 80 }), team.seller.token);
  await sell(guest(event, type, {}, { quantity: 2 }), team.seller.token);
  await undo(cash, 200, cash.tickets[0].id);
  const url = `${COUNTER}?eventId=${event}`;
  const book = await call<Book>("GET", url, 200);
  assert.equal(book.total, 3);
  const totals = book.totals.map(({ kind, method, tickets, taken, returned }) => ({ kind, method, tickets, taken, returned })).sort((a, b) => b.taken - a.taken);
  assert.deepEqual(totals, [
    { kind: "SALE", method: "CASH", tickets: 2, taken: 300, returned: 100 },
    { kind: "SALE", method: "UPI", tickets: 1, taken: 80, returned: 0 },
    { kind: "GUEST", method: null, tickets: 2, taken: 0, returned: 0 },
  ]);
  for (const [q, hits] of [["SLIP-9", 1], ["100%", 1], ["asha", 1], [cash.orderRef, 1], [cash.tickets[1].code, 1], ["%", 1], ["nobody", 0]] as const) assert.equal((await call<Book>("GET", `${url}&q=${encodeURIComponent(q)}`, 200)).total, hits, q);
  // Just after midnight in India is still the day before in UTC.
  await prisma.eventCounterSale.update({ where: { id: cash.id }, data: { createdAt: new Date("2026-03-09T19:00:00Z") } });
  assert.deepEqual((await call<Book>("GET", `${url}&day=2026-03-10`, 200)).sales.map((row) => row.id), [cash.id]);
  assert.equal((await call<Book>("GET", `${url}&day=2026-03-09`, 200)).total, 0);
  await call("GET", `${url}&day=2026-02-31`, 400);
});

test("a calendar day starts and ends where it does in that place", () => {
  const hours = (day: string, zone: string) => { const { from, to } = localDayRange(day, zone); return [from.toISOString(), (to.getTime() - from.getTime()) / 3_600_000]; };
  assert.deepEqual(hours("2026-03-10", "Asia/Kolkata"), ["2026-03-09T18:30:00.000Z", 24]);
  assert.deepEqual(hours("2026-03-10", "Asia/Kathmandu"), ["2026-03-09T18:15:00.000Z", 24]);
  assert.deepEqual(hours("2026-03-29", "Europe/London"), ["2026-03-29T00:00:00.000Z", 23]);
  assert.deepEqual(hours("2026-10-25", "Europe/London"), ["2026-10-24T23:00:00.000Z", 25]);
  assert.deepEqual(hours("2026-06-01", "Pacific/Kiritimati"), ["2026-05-31T10:00:00.000Z", 24]);
  assert.deepEqual(hours("2026-06-01", "Pacific/Pago_Pago"), ["2026-06-01T11:00:00.000Z", 24]);
  assert.deepEqual(hours("2026-03-10", "Not/AZone"), ["2026-03-09T18:30:00.000Z", 24]);
});

test("the tickets print as one PDF", async () => {
  const sale = await sell(guest(show, entry, { attendeeEmail: mail("print") }, { quantity: 2 }));
  const res = await raw("GET", `${COUNTER}/${sale.id}/tickets.pdf`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  const pdf = Buffer.from(await res.arrayBuffer()).toString("latin1");
  assert.equal(pdf.slice(0, 5), "%PDF-");
  assert.ok((pdf.match(/\/Type \/Page\b/g) ?? []).length >= 2);
});

test("cancelling the event: counter money is the organizer's to return, and people without email are counted", async () => {
  const event = await makeEvent();
  const type = await makeType(event, "Off", 100, 50);
  const cash = await sell(paid(event, type, {}, { quantity: 2, unitPrice: 100 }));
  await sell(guest(event, type, { attendeeEmail: mail("told") }));
  const preview = await call<{ preview?: unknown } & Record<string, unknown>>("GET", `/api/events/${event}/cancellation/preview`, 200);
  const view = (preview.preview ?? preview) as { refunds: { orders: number }; notRefunded: { directToOrganizer: number; free: number }; notices: { attendees: number; withoutEmail: number } };
  assert.equal(view.refunds.orders, 0);
  assert.equal(view.notRefunded.directToOrganizer, 1);
  assert.equal(view.notices.attendees, 1);
  assert.equal(view.notices.withoutEmail, 2);
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: cash.paymentId! } })).status, "paid");
});

test("someone removed from the team can't undo a sale that is on its way", async () => {
  const sale = await sell(guest(show, entry), team.seller.token);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: team.seller.id } });
  await prisma.organizerMembership.updateMany({ where: { userId: user.id }, data: { status: "invited" } });
  await assert.rejects(undoCounterSale(user, sale.id, null), /Sale not found/);
  await prisma.organizerMembership.updateMany({ where: { userId: user.id }, data: { status: "active" } });
});

// ---------------------------------------------------------------------------
// The live hall
// ---------------------------------------------------------------------------

interface HallState { version: string; today: boolean; states: string; types: Array<{ id: string; tickets: number; arrived: number; unseated: number; unseatedArrived: number }> }
const settle = () => new Promise((resolve) => setTimeout(resolve, 1600));
const hallState = async (event: string, token = team.scanner.token) => { await settle(); return call<HallState>("GET", `${SCAN}/hall/state?eventId=${event}`, 200, undefined, token); };

test("the hall fills up as people are scanned in", async () => {
  const event = await makeEvent({ start: 0 });
  const type = await makeType(event, "Seat");
  const standing = await makeType(event, "Standing", 0, 20);
  await makeSeats(type, "Hall", "L", 5);
  const [l1, l2, l5] = [await seat(event, "L", 1), await seat(event, "L", 2), await seat(event, "L", 5)];
  await block(type, [l5.id]);
  const sale = await sell(paid(event, type, { attendeeName: "Ravi", attendeePhone: "99999" }, { quantity: 2, seatIds: [l1.id, l2.id] }));
  const crowd = await sell(guest(event, standing, {}, { quantity: 3 }));

  const hall = await call<{ version: string; seats: Array<Record<string, unknown>>; layout: { stageLabel?: string } }>("GET", `${SCAN}/hall?eventId=${event}`, 200, undefined, team.scanner.token);
  assert.equal(hall.seats.length, 5);
  assert.ok(!JSON.stringify(hall).includes("Ravi"), "no names in the hall");
  const before = await hallState(event);
  assert.equal(before.version, hall.version);
  assert.equal(before.states, "sseex");
  assert.equal(before.today, false);

  const [one] = sale.tickets.filter((ticket) => ticket.seatLabel?.endsWith("seat 1"));
  await call("POST", SCAN, 200, { qrPayload: buildQrPayload(one.id, one.code), eventId: event }, team.scanner.token);
  await call("POST", SCAN, 200, { ticketId: crowd.tickets[0].id, eventId: event }, team.scanner.token);
  const after = await hallState(event);
  assert.equal(after.states, "iseex");
  assert.deepEqual(after.types.sort((a, b) => a.tickets - b.tickets), [{ id: type, tickets: 2, arrived: 1, unseated: 0, unseatedArrived: 0 }, { id: standing, tickets: 3, arrived: 1, unseated: 3, unseatedArrived: 1 }]);

  const held = await call<{ ticket: { attendeeName: string; arrived: boolean; lastScanAt: string } }>("GET", `${SCAN}/hall/seat?eventId=${event}&seatId=${l1.id}`, 200, undefined, team.scanner.token);
  assert.equal(held.ticket.attendeeName, "Ravi");
  assert.ok(held.ticket.arrived && held.ticket.lastScanAt);
  assert.equal((await call<{ ticket: null }>("GET", `${SCAN}/hall/seat?eventId=${event}&seatId=${l5.id}`, 200)).ticket, null);
  // A seat of another event, and a ticket that was undone.
  await call("GET", `${SCAN}/hall/seat?eventId=${event}&seatId=${(await seat(show, "A", 1)).id}`, 404);
  await undo(sale, 200, sale.tickets.find((ticket) => ticket.id !== one.id)!.id);
  assert.equal((await hallState(event)).states, "ieeex");
  // More seats: a new version, so the page loads the hall again.
  await makeSeats(type, "Hall", "M", 1);
  assert.notEqual((await hallState(event)).version, hall.version);
});

test("a show of several days counts who is here today", async () => {
  const event = await makeEvent({ start: -1, end: 1 });
  const type = await makeType(event, "Pass", 0);
  await makeSeats(type, "Hall", "D", 2);
  const [d1, d2] = [await seat(event, "D", 1), await seat(event, "D", 2)];
  const sale = await sell(guest(event, type, {}, { quantity: 2, seatIds: [d1.id, d2.id] }));
  await call("POST", SCAN, 200, { qrPayload: buildQrPayload(sale.tickets[0].id, sale.tickets[0].code), eventId: event }, team.scanner.token);
  const first = sale.tickets[0].seatLabel!.endsWith("seat 1") ? "is" : "si";
  let state = await hallState(event);
  assert.equal(state.today, true);
  assert.equal(state.states, first);
  // Yesterday's scan does not fill today's seat.
  await prisma.eventTicketCheckIn.updateMany({ where: { eventId: event }, data: { scannedAt: new Date(Date.now() - DAY) } });
  state = await hallState(event);
  assert.equal(state.states, "ss");
  const held = await call<{ ticket: { arrived: boolean; lastScanAt: string } }>("GET", `${SCAN}/hall/seat?eventId=${event}&seatId=${sale.tickets[0].seatLabel!.endsWith("seat 1") ? d1.id : d2.id}`, 200);
  assert.equal(held.ticket.arrived, false);
  assert.ok(held.ticket.lastScanAt);
  // After the last day everyone who ever came counts.
  await prisma.event.update({ where: { id: event }, data: { startDate: new Date(`${dayFrom(-4)}T00:00:00Z`), endDate: new Date(`${dayFrom(-2)}T00:00:00Z`) } });
  state = await hallState(event);
  assert.deepEqual([state.today, state.states], [false, first]);
});

test("only people who may scan at this event see its hall", async () => {
  for (const path of ["hall", "hall/state", `hall/seat`]) {
    const url = `${SCAN}/${path}?eventId=${show}&seatId=${crypto.randomUUID()}`;
    await call("GET", url, 403, undefined, other.token);
    await call("GET", url, 403, undefined, team.finance.token);
    assert.ok([401, 403].includes((await raw("GET", url, undefined, buyer.token)).status));
    assert.equal((await raw("GET", url, undefined, "")).status, 401);
    await call("GET", `${SCAN}/${path}`, 400);
  }
  await prisma.eventModuleEnablement.updateMany({ where: { eventId: show, moduleType: "CHECK_IN" }, data: { enabled: false } });
  await call("GET", `${SCAN}/hall/state?eventId=${show}`, 409);
  await prisma.eventModuleEnablement.updateMany({ where: { eventId: show, moduleType: "CHECK_IN" }, data: { enabled: true } });
});

test("5,000 seats: selling 100 at once and reading the hall are quick", async () => {
  const event = await makeEvent({ start: 0 });
  const type = await makeType(event, "Arena", 100, 5000);
  await prisma.eventSeat.createMany({ data: Array.from({ length: 5000 }, (_, i) => ({ eventId: event, eventTicketTypeId: type, section: "Hall", row: `R${Math.floor(i / 50)}`, number: String((i % 50) + 1), position: i % 50, x: (i % 50) * 36, y: Math.floor(i / 50) * 44 + 200 })) });
  const seats = await prisma.eventSeat.findMany({ where: { eventId: event }, take: 100, select: { id: true } });
  let started = Date.now();
  const sale = await sell(paid(event, type, {}, { quantity: 100, unitPrice: 100, seatIds: seats.map((s) => s.id) }));
  assert.equal(sale.tickets.length, 100);
  assert.ok(Date.now() - started < 8000, `sale ${Date.now() - started} ms`);
  started = Date.now();
  const state = await call<HallState>("GET", `${SCAN}/hall/state?eventId=${event}`, 200);
  assert.equal(state.states.length, 5000);
  assert.equal(state.states.split("s").length - 1, 100);
  assert.ok(Date.now() - started < 1500, `state ${Date.now() - started} ms`);
});
