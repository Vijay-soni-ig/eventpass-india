import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { createPricingVersion } from "../src/lib/pricingVersion";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";

/**
 * Who pays the payment processing fee is set per Event, separately for
 * visitor tickets and exhibitor stall bookings. The setting is read on the
 * server when an order is created (never from the client), snapshotted on
 * the Payment, and shown as its own line only when the buyer pays it.
 * Active pricing version in tests: launch-2026-12 (no platform fee, 2.36%).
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
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { paymentId: true } });
    const paymentIds = orders.map((order) => order.paymentId);
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventRegistration.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.pricingVersion.deleteMany({ where: { code: `split-${ts}` } });
  } catch (error) {
    console.error("processingFeePayer cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

async function signup(label: string) {
  const email = `fee-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `fee:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Fee ${label}`, userType: "visitor" }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.ok(body.token, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token, email };
}

async function newConference(token: string, price: number) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Fee conference ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const body = await res.json() as { event: { id: string; ticketProcessingFeePaidBy: string; stallProcessingFeePaidBy: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  assert.equal(body.event.ticketProcessingFeePaidBy, "organizer", "organizer absorbs by default");
  assert.equal(body.event.stallProcessingFeePaidBy, "organizer");
  eventIds.push(body.event.id);
  await prisma.event.update({ where: { id: body.event.id }, data: { status: "PUBLISHED" } });
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: body.event.id, moduleType: "TICKETING" } },
    create: { eventId: body.event.id, moduleType: "TICKETING", enabled: true },
    update: { enabled: true },
  });
  const ticketType = await prisma.eventTicketType.create({ data: { eventId: body.event.id, name: "General", capacity: 100, maxPerOrder: 5, price, status: "ACTIVE" } });
  return { eventId: body.event.id, ticketTypeId: ticketType.id };
}

async function patchEvent(token: string, eventId: string, data: Record<string, unknown>) {
  return fetch(`${baseUrl}/api/events/${eventId}`, { method: "PATCH", headers: auth(token), body: JSON.stringify(data) });
}

async function buyTicket(eventId: string, ticketTypeId: string, label: string) {
  const visitor = await signup(label);
  const held = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: auth(visitor.token),
    body: JSON.stringify({ eventTicketTypeId: ticketTypeId, attendeeName: "Fee Visitor", attendeeEmail: visitor.email, quantity: 1 }),
  });
  const heldBody = await held.json() as { reservation: { id: string } };
  assert.equal(held.status, 201, JSON.stringify(heldBody));
  const res = await fetch(`${baseUrl}/api/event-ticket-orders`, { method: "POST", headers: auth(visitor.token), body: JSON.stringify({ reservationId: heldBody.reservation.id }) });
  const body = await res.json() as { order: { totalAmount: string | number }; payment: { id: string }; checkout: { amount: number } };
  assert.equal(res.status, 201, JSON.stringify(body));
  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: body.payment.id } });
  return { order: body.order, checkout: body.checkout, payment, eventId };
}

async function quote(query: string) {
  const res = await fetch(`${baseUrl}/api/pricing/quote?${query}`);
  return { status: res.status, body: await res.json() as { breakdown?: { totalAmount: number; gatewayFeeAmount: number; processingFeePaidBy: string } } };
}

test("visitor tickets: buyer-pays adds the processing fee to the order; organizer-pays keeps the price unchanged", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "fee-tickets", ts);
  organizerIds.push(organizer.organizerId);
  const { eventId, ticketTypeId } = await newConference(organizer.token, 1000);

  const absorbed = await buyTicket(eventId, ticketTypeId, "absorbed");
  assert.equal(Number(absorbed.order.totalAmount), 1000);
  assert.equal(absorbed.checkout.amount, 1000);
  assert.equal(absorbed.payment.processingFeePaidBy, "organizer");
  assert.equal(Number(absorbed.payment.gatewayFeeAmount), 23.6);
  assert.equal(Number(absorbed.payment.organizerAmount), 976.4);

  const patched = await patchEvent(organizer.token, eventId, { ticketProcessingFeePaidBy: "buyer" });
  assert.equal(patched.status, 200, await patched.clone().text());

  const buyerPays = await buyTicket(eventId, ticketTypeId, "buyer-pays");
  assert.equal(Number(buyerPays.order.totalAmount), 1024.17);
  assert.equal(buyerPays.checkout.amount, 1024.17, "the gateway order is opened for the fee-inclusive total");
  assert.equal(buyerPays.payment.processingFeePaidBy, "buyer");
  assert.equal(Number(buyerPays.payment.gatewayFeeAmount), 24.17);
  assert.equal(Number(buyerPays.payment.organizerAmount), 1000, "the organizer still nets the full ticket price");

  // The earlier order keeps its snapshot.
  const earlier = await prisma.payment.findUniqueOrThrow({ where: { id: absorbed.payment.id } });
  assert.equal(earlier.processingFeePaidBy, "organizer");
  assert.equal(Number(earlier.amount), 1000);

  const audit = await prisma.auditLog.findFirst({ where: { entityId: eventId, action: "event.updated" }, orderBy: { createdAt: "desc" } });
  assert.deepEqual((audit?.metadata as { changedFields?: string[] } | null)?.changedFields, ["ticketProcessingFeePaidBy"]);
});

test("the quote reads the right setting for tickets and for stalls", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "fee-quote", ts);
  organizerIds.push(organizer.organizerId);
  const { eventId } = await newConference(organizer.token, 1000);
  assert.equal((await patchEvent(organizer.token, eventId, { stallProcessingFeePaidBy: "buyer" })).status, 200);

  const ticket = await quote(`baseAmount=1000&eventId=${eventId}&kind=ticket`);
  assert.equal(ticket.status, 200);
  assert.equal(ticket.body.breakdown?.totalAmount, 1000);
  assert.equal(ticket.body.breakdown?.processingFeePaidBy, "organizer");

  const stall = await quote(`baseAmount=1000&eventId=${eventId}&kind=stall`);
  assert.equal(stall.body.breakdown?.totalAmount, 1024.17);
  assert.equal(stall.body.breakdown?.processingFeePaidBy, "buyer");

  assert.equal((await quote(`baseAmount=1000&eventId=${eventId}`)).status, 400, "eventId needs kind");
  assert.equal((await quote(`baseAmount=1000&eventId=00000000-0000-4000-8000-000000000000&kind=ticket`)).status, 404);
  // Event ids are plain strings (seeded and legacy ids are not always UUIDs): an unknown one is a 404, not a 400.
  assert.equal((await quote(`baseAmount=1000&eventId=legacy-event-001&kind=ticket`)).status, 404);
  assert.equal((await quote("baseAmount=1000")).body.breakdown?.totalAmount, 1000, "no event: organizer absorbs");
});

test("exhibitor stalls: the event's stall setting applies, independent of the ticket setting", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "fee-stalls", ts);
  organizerIds.push(organizer.organizerId);
  const exhibitionId = organizer.firstExhibitionId;
  const eventId = (await prisma.exhibition.findUniqueOrThrow({ where: { id: exhibitionId } })).eventId;
  assert.ok(eventId, "bootstrap exhibition is linked to an event");
  eventIds.push(eventId);

  // A linked Event can still set the fee payer (it is not a mirrored field).
  const patched = await patchEvent(organizer.token, eventId, { stallProcessingFeePaidBy: "buyer", ticketProcessingFeePaidBy: "organizer" });
  assert.equal(patched.status, 200, await patched.clone().text());

  const stall = await createStall(baseUrl, organizer.token, exhibitionId, 4000);
  const stallId = stall.body.stall?.id ?? stall.body.id;
  const exhibitor = await applyAsExhibitor(baseUrl, exhibitionId, "fee-stall-exhibitor", ts);
  assert.equal((await approveParticipation(baseUrl, organizer.token, exhibitionId, exhibitor.participationId)).status, 200);
  const select = await fetch(`${baseUrl}/api/exhibitor/participations/${exhibitor.participationId}/stall`, { method: "POST", headers: auth(exhibitor.token), body: JSON.stringify({ stallId }) });
  assert.equal(select.status, 200, await select.clone().text());
  const pay = await fetch(`${baseUrl}/api/exhibitor/participations/${exhibitor.participationId}/payment`, { method: "POST", headers: auth(exhibitor.token), body: JSON.stringify({}) });
  const payBody = await pay.json() as { payment: Record<string, unknown> & { id: string } };
  assert.equal(pay.status, 201, JSON.stringify(payBody));
  // The exhibitor sees the fees they pay, never the organizer's share or the raw gateway response.
  const hidden = ["metadata", "organizerAmount", "platformRevenueAmount", "paymentAccountId", "pricingVersionId"];
  for (const field of hidden) assert.equal(field in payBody.payment, false, `payment.${field} must not be returned`);
  assert.equal(Number(payBody.payment.gatewayFeeAmount), 96.68);
  const resume = await fetch(`${baseUrl}/api/exhibitor/participations/${exhibitor.participationId}/payment`, { method: "POST", headers: auth(exhibitor.token), body: JSON.stringify({}) });
  const resumeBody = await resume.json() as { payment: Record<string, unknown> & { id: string }; booking: { payment: Record<string, unknown> } };
  assert.equal(resume.status, 200, JSON.stringify(resumeBody));
  assert.equal(resumeBody.payment.id, payBody.payment.id, "the open attempt is resumed");
  for (const field of hidden) {
    assert.equal(field in resumeBody.payment, false, `resumed payment.${field} must not be returned`);
    assert.equal(field in resumeBody.booking.payment, false, `resumed booking.payment.${field} must not be returned`);
  }

  const payment = await prisma.payment.findUniqueOrThrow({ where: { id: payBody.payment.id } });
  assert.equal(payment.processingFeePaidBy, "buyer");
  assert.equal(Number(payment.baseAmount), 4000);
  assert.equal(Number(payment.amount), 4096.68);
  assert.equal(Number(payment.gatewayFeeAmount), 96.68);
  assert.equal(Number(payment.organizerAmount), 4000);
});

test("only the event's own organizer can change who pays, and only to a known value", async () => {
  const owner = await bootstrapOrganizer(baseUrl, "fee-owner", ts);
  const other = await bootstrapOrganizer(baseUrl, "fee-other", ts);
  organizerIds.push(owner.organizerId, other.organizerId);
  const { eventId } = await newConference(owner.token, 500);

  assert.equal((await patchEvent(other.token, eventId, { ticketProcessingFeePaidBy: "buyer" })).status, 404);
  assert.equal((await patchEvent(owner.token, eventId, { ticketProcessingFeePaidBy: "split" })).status, 400);
  assert.equal((await patchEvent(owner.token, eventId, { stallProcessingFeePaidBy: "attendee" })).status, 400);
  const event = await prisma.event.findUniqueOrThrow({ where: { id: eventId } });
  assert.equal(event.ticketProcessingFeePaidBy, "organizer");
  assert.equal(event.stallProcessingFeePaidBy, "organizer");
});

test("a split platform-fee payer can no longer be configured", async () => {
  await assert.rejects(
    () => createPricingVersion({ code: `split-${ts}`, feePaidBy: "split" as unknown as "organizer", active: false }),
    /split/,
  );
});
