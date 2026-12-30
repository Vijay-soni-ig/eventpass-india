import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";

/**
 * Refund requests: a visitor asks to cancel one paid ticket, an exhibitor asks to cancel a paid stall,
 * and the organizer approves (which runs the normal refund pipeline, once) or declines. Covers
 * ownership, tenant isolation, duplicate and concurrent decisions.
 */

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
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { id: true, paymentId: true } });
    const exhibitions = await prisma.exhibition.findMany({ where: { eventId: { in: eventIds } }, select: { id: true } });
    const stallPayments = await prisma.stallBooking.findMany({ where: { exhibitionId: { in: exhibitions.map((row) => row.id) } }, select: { paymentId: true } });
    const paymentIds = [...orders.map((order) => order.paymentId), ...stallPayments.map((row) => row.paymentId).filter((id): id is string => Boolean(id))];
    const requests = await prisma.refundRequest.findMany({ where: { paymentId: { in: paymentIds } }, select: { id: true } });
    for (const { id } of requests) {
      await prisma.$executeRaw`DELETE FROM notification_deliveries WHERE intent_id IN (SELECT id FROM notification_intents WHERE idempotency_key LIKE ${`refund-request%:${id}`})`;
      await prisma.$executeRaw`DELETE FROM notification_intents WHERE idempotency_key LIKE ${`refund-request%:${id}`}`;
    }
    await prisma.refundRequest.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.eventTicketCheckIn.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.refund.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: orders.map((order) => order.paymentId) } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("refundRequests cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function signup(label: string, userType: "visitor" | "exhibitor" = "visitor") {
  const email = `rr-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `rr:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `RR ${label}`, userType }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.ok(body.token, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token, userId: body.user.id, email };
}

async function newOrganizer(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `rr-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  return organizer;
}

/** A published, standalone conference with paid ticketing and check-in enabled. */
async function newConference(token: string, title: string, price = 500) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `${title} ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const body = await res.json() as { event: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  const eventId = body.event.id;
  eventIds.push(eventId);
  await prisma.event.update({ where: { id: eventId }, data: { status: "PUBLISHED" } });
  for (const moduleType of ["TICKETING", "CHECK_IN"] as const) {
    await prisma.eventModuleEnablement.upsert({
      where: { eventId_moduleType: { eventId, moduleType } },
      create: { eventId, moduleType, enabled: true },
      update: { enabled: true },
    });
  }
  const ticketType = await prisma.eventTicketType.create({ data: { eventId, name: "General", capacity: 100, maxPerOrder: 5, price, status: "ACTIVE" } });
  return { eventId, ticketTypeId: ticketType.id };
}

async function reserve(token: string, ticketTypeId: string, email: string) {
  const res = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventTicketTypeId: ticketTypeId, attendeeName: "RR Visitor", attendeeEmail: email, quantity: 1 }),
  });
  return { status: res.status, body: await res.json() as { reservation?: { id: string }; error?: string } };
}

async function openOrder(token: string, reservationId: string) {
  const res = await fetch(`${baseUrl}/api/event-ticket-orders`, { method: "POST", headers: auth(token), body: JSON.stringify({ reservationId }) });
  const body = await res.json() as { order: { id: string }; payment: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  return body;
}

async function mockCapture(token: string, paymentId: string) {
  const res = await fetch(`${baseUrl}/api/payments/${paymentId}/mock-complete`, { method: "POST", headers: auth(token), body: JSON.stringify({ outcome: "success" }) });
  assert.equal(res.status, 200, await res.clone().text());
}

async function buyPaidTicket(eventId: string, ticketTypeId: string, label: string) {
  const visitor = await signup(label);
  const held = await reserve(visitor.token, ticketTypeId, visitor.email);
  assert.ok(held.body.reservation, JSON.stringify(held.body));
  const { order, payment } = await openOrder(visitor.token, held.body.reservation.id);
  await mockCapture(visitor.token, payment.id);
  const paid = await prisma.eventTicketOrder.findUniqueOrThrow({ where: { id: order.id }, include: { tickets: true } });
  assert.equal(paid.status, "PAID");
  return { ...visitor, orderId: order.id, paymentId: payment.id, ticket: paid.tickets[0] };
}

const post = (token: string, path: string, body: unknown = {}) =>
  fetch(`${baseUrl}${path}`, { method: "POST", headers: auth(token), body: JSON.stringify(body) });


const get = (token: string, path: string) => fetch(`${baseUrl}${path}`, { headers: auth(token) });

/** A visitor with a paid ticket on a fresh event owned by `organizer`. */
async function setupTicket(label: string) {
  const organizer = await newOrganizer(label);
  const { eventId, ticketTypeId } = await newConference(organizer.token, `RR ${label}`);
  const buyer = await buyPaidTicket(eventId, ticketTypeId, label);
  return { organizer, eventId, buyer };
}

test("a visitor can ask for a refund on their own paid ticket, once, and nobody else can", async () => {
  const { organizer, buyer } = await setupTicket("ticket");
  const stranger = await signup("ticket-stranger");

  assert.equal((await post(stranger.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "not my ticket" })).status, 404);
  assert.equal((await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "x" })).status, 400, "a reason is required");

  const created = await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "I can no longer travel" });
  assert.equal(created.status, 201, await created.clone().text());
  const second = await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "asking again" });
  assert.equal(second.status, 409, "one pending request per ticket");

  const mine = await (await get(buyer.token, "/api/refund-requests/mine")).json() as { requests: Array<{ status: string }> };
  assert.equal(mine.requests.length, 1);
  assert.equal(mine.requests[0].status, "PENDING");

  // The organizer sees it, with what is being refunded; another organizer does not.
  const listed = await (await get(organizer.token, "/api/organizer/payments/refund-requests?status=pending")).json() as { requests: Array<{ id: string; kind: string; requesterEmail: string }> };
  assert.equal(listed.requests.length, 1);
  assert.equal(listed.requests[0].kind, "TICKET");
  assert.equal(listed.requests[0].requesterEmail, buyer.email);
  const otherOrganizer = await newOrganizer("ticket-other");
  const otherList = await (await get(otherOrganizer.token, "/api/organizer/payments/refund-requests")).json() as { requests: unknown[] };
  assert.equal(otherList.requests.length, 0, "tenant isolation");
  // It waits on the organizer's own dashboard, and only on theirs.
  const waiting = async (token: string) => ((await (await get(token, "/api/organizer/analytics/attention")).json()) as { items: Array<{ id: string; title: string }> }).items.find((item) => item.id === "refund-requests");
  assert.match((await waiting(organizer.token))!.title, /^1 refund request waiting/);
  assert.equal(await waiting(otherOrganizer.token), undefined);

  const hijack = await post(otherOrganizer.token, `/api/organizer/payments/refund-requests/${listed.requests[0].id}/decision`, { decision: "APPROVE" });
  assert.equal(hijack.status, 404);
  assert.equal((await post(buyer.token, `/api/organizer/payments/refund-requests/${listed.requests[0].id}/decision`, { decision: "APPROVE" })).status, 403, "the requester can't approve their own request");
});

test("a used or cancelled ticket can't be refunded, and a request can be withdrawn", async () => {
  const { buyer } = await setupTicket("used");
  await prisma.eventTicket.update({ where: { id: buyer.ticket.id }, data: { checkedInAt: new Date() } });
  const used = await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "already entered" });
  assert.equal(used.status, 409);
  await prisma.eventTicket.update({ where: { id: buyer.ticket.id }, data: { checkedInAt: null } });

  const created = await (await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "changed my mind" })).json() as { request: { id: string } };
  assert.equal((await post(buyer.token, `/api/refund-requests/${created.request.id}/withdraw`)).status, 200);
  assert.equal((await post(buyer.token, `/api/refund-requests/${created.request.id}/withdraw`)).status, 404, "already withdrawn");
  // After withdrawing, asking again is allowed.
  assert.equal((await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "ok, asking again" })).status, 201);
});

test("approving starts exactly one refund for that ticket, even when two people click at once", async () => {
  const { organizer, buyer, eventId } = await setupTicket("approve");
  const created = await (await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "can't make it" })).json() as { request: { id: string } };
  const path = `/api/organizer/payments/refund-requests/${created.request.id}/decision`;

  const results = await Promise.all([post(organizer.token, path, { decision: "APPROVE" }), post(organizer.token, path, { decision: "APPROVE" })]);
  const statuses = results.map((res) => res.status).sort();
  assert.deepEqual(statuses, [200, 409], JSON.stringify(await Promise.all(results.map((res) => res.clone().text()))));

  const refunds = await prisma.refund.findMany({ where: { paymentId: buyer.paymentId } });
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].reason, "CUSTOMER_REQUEST");
  assert.equal(refunds[0].eventTicketId, buyer.ticket.id);
  const request = await prisma.refundRequest.findUniqueOrThrow({ where: { id: created.request.id } });
  assert.equal(request.status, "APPROVED");
  assert.equal(request.refundId, refunds[0].id);
  assert.ok(eventId);

  // Until the gateway confirms, the gate refuses the ticket, so the visitor's own screens say so too.
  assert.equal(refunds[0].status, "PROCESSING");
  const shown = await (await get(buyer.token, `/api/event-tickets/${buyer.ticket.id}`)).json() as { ticket: { status: string; refundInProgress: boolean } };
  assert.deepEqual([shown.ticket.status, shown.ticket.refundInProgress], ["ACTIVE", true]);
  const mineList = await (await get(buyer.token, "/api/event-tickets/mine")).json() as { tickets: Array<{ id: string; refundInProgress: boolean }> };
  assert.equal(mineList.tickets.find((ticket) => ticket.id === buyer.ticket.id)?.refundInProgress, true);

  // A friend can't be given a ticket whose money is already going back.
  const friend = await signup("approve-friend");
  assert.equal((await post(buyer.token, `/api/event-tickets/${buyer.ticket.id}/transfer`, { email: friend.email })).status, 409);

  // The visitor is told.
  const intent = await prisma.$queryRaw<Array<{ event_type: string; payload: Record<string, unknown> }>>`
    SELECT event_type, payload FROM notification_intents WHERE idempotency_key = ${`refund-request-decided:${created.request.id}`}`;
  assert.equal(intent.length, 1);
  assert.equal(intent[0].payload.approved, true);

  // A decided request can't be decided again.
  assert.equal((await post(organizer.token, path, { decision: "DECLINE", note: "too late" })).status, 409);
});

test("declining needs a reason, tells the visitor, and lets them ask again later", async () => {
  const { organizer, buyer } = await setupTicket("decline");
  const created = await (await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "can't make it" })).json() as { request: { id: string } };
  const path = `/api/organizer/payments/refund-requests/${created.request.id}/decision`;
  assert.equal((await post(organizer.token, path, { decision: "DECLINE" })).status, 400);
  const declined = await post(organizer.token, path, { decision: "DECLINE", note: "Tickets are non-refundable within 7 days" });
  assert.equal(declined.status, 200, await declined.clone().text());
  assert.equal((await prisma.refund.count({ where: { paymentId: buyer.paymentId } })), 0, "declining never refunds");
  const mine = await (await get(buyer.token, "/api/refund-requests/mine")).json() as { requests: Array<{ status: string; decisionNote: string }> };
  assert.equal(mine.requests[0].status, "DECLINED");
  assert.match(mine.requests[0].decisionNote, /non-refundable/);
  const intent = await prisma.$queryRaw<Array<{ payload: Record<string, unknown> }>>`
    SELECT payload FROM notification_intents WHERE idempotency_key = ${`refund-request-decided:${created.request.id}`}`;
  assert.equal(intent[0].payload.approved, false);
  assert.equal((await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "please reconsider" })).status, 201);
});

test("an exhibitor can ask for a refund on a paid stall, and approving frees the stall", async () => {
  const organizer = await newOrganizer("stall");
  const exhibitionId = organizer.firstExhibitionId;
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).eventId;
  assert.ok(eventId);
  eventIds.push(eventId);
  const stall = await createStall(baseUrl, organizer.token, exhibitionId, 4000);
  const stallId = stall.body.stall?.id ?? stall.body.id;
  const exhibitor = await applyAsExhibitor(baseUrl, exhibitionId, "rr-exhibitor", ts);
  const other = await applyAsExhibitor(baseUrl, exhibitionId, "rr-exhibitor-other", ts);
  assert.equal((await approveParticipation(baseUrl, organizer.token, exhibitionId, exhibitor.participationId)).status, 200);
  assert.equal((await post(exhibitor.token, `/api/exhibitor/participations/${exhibitor.participationId}/stall`, { stallId })).status, 200);

  // Nothing paid yet.
  assert.equal((await post(exhibitor.token, "/api/refund-requests", { participationId: exhibitor.participationId, reason: "nothing to refund" })).status, 409);

  const pay = await post(exhibitor.token, `/api/exhibitor/participations/${exhibitor.participationId}/payment`);
  const payBody = await pay.json() as { payment: { id: string } };
  assert.equal(pay.status, 201, JSON.stringify(payBody));
  await mockCapture(exhibitor.token, payBody.payment.id);

  assert.equal((await post(other.token, "/api/refund-requests", { participationId: exhibitor.participationId, reason: "not mine" })).status, 404);
  const created = await post(exhibitor.token, "/api/refund-requests", { participationId: exhibitor.participationId, reason: "We can't exhibit any more" });
  assert.equal(created.status, 201, await created.clone().text());
  const { request } = await created.json() as { request: { id: string } };

  const approve = await post(organizer.token, `/api/organizer/payments/refund-requests/${request.id}/decision`, { decision: "APPROVE" });
  assert.equal(approve.status, 200, await approve.clone().text());
  const refund = await prisma.refund.findFirstOrThrow({ where: { paymentId: payBody.payment.id } });
  assert.equal(Number(refund.amount), 4000);
  const confirm = await post(organizer.token, `/api/organizer/payments/${payBody.payment.id}/refunds/${refund.id}/mock-complete`, { outcome: "success" });
  assert.equal(confirm.status, 200, await confirm.clone().text());
  assert.equal((await prisma.stall.findUniqueOrThrow({ where: { id: stallId } })).status, "available");
});

test("the organizer's refund cutoff stops new requests, shows on the ticket, and can be removed", async () => {
  const { organizer, eventId, buyer } = await setupTicket("window");
  const patch = (body: unknown) => fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: auth(organizer.token), body: JSON.stringify(body) });

  // Only whole hours from 0 to 720 are accepted, and only the organizer's own event can be changed.
  assert.equal((await patch({ refundCutoffHours: 721 })).status, 400);
  assert.equal((await patch({ refundCutoffHours: 1.5 })).status, 400);
  const stranger = await newOrganizer("window-other");
  assert.equal((await fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: auth(stranger.token), body: JSON.stringify({ refundCutoffHours: 24 }) })).status, 404);
  assert.equal((await patch({ refundCutoffHours: 48 })).status, 200);
  assert.equal((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).refundCutoffHours, 48);

  // The event is 10 days away, so a 48 hour cutoff is still open and the ticket says when it closes.
  const startDate = new Date(Date.now() + 10 * 86_400_000);
  startDate.setUTCHours(0, 0, 0, 0);
  await prisma.event.update({ where: { id: eventId }, data: { startDate, endDate: startDate, startTime: "10:00", timezone: "Asia/Kolkata" } });
  const open = await (await get(buyer.token, `/api/event-tickets/${buyer.ticket.id}`)).json() as { ticket: { refundCutoffHours: number; refundClosesAt: string; refundWindowOpen: boolean } };
  assert.equal(open.ticket.refundCutoffHours, 48);
  assert.equal(open.ticket.refundWindowOpen, true);
  assert.equal(new Date(open.ticket.refundClosesAt).getTime(), startDate.getTime() + (10 * 60 - 330) * 60_000 - 48 * 3_600_000);
  const tickets = await (await fetch(`${baseUrl}/api/public/events/${eventId}/tickets`)).json() as { event: { refundCutoffHours: number } };
  assert.equal(tickets.event.refundCutoffHours, 48);

  // A 480 hour (20 day) cutoff has already passed for an event 10 days away: the request is refused with the date.
  assert.equal((await patch({ refundCutoffHours: 480 })).status, 200);
  const refused = await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "I can no longer travel" });
  assert.equal(refused.status, 409);
  assert.match(((await refused.json()) as { error: string }).error, /Refund requests for this event closed on/);
  assert.equal(await prisma.refundRequest.count({ where: { eventTicketId: buyer.ticket.id } }), 0, "nothing was created");
  const closed = await (await get(buyer.token, `/api/event-tickets/${buyer.ticket.id}`)).json() as { ticket: { refundWindowOpen: boolean } };
  assert.equal(closed.ticket.refundWindowOpen, false);

  // Removing the cutoff goes back to the organizer judging each request.
  assert.equal((await patch({ refundCutoffHours: null })).status, 200);
  const allowed = await post(buyer.token, "/api/refund-requests", { eventTicketId: buyer.ticket.id, reason: "I can no longer travel" });
  assert.equal(allowed.status, 201, await allowed.clone().text());
});
