import assert from "node:assert/strict";
import { prisma } from "../../src/lib/prisma";
import { createLegacyTicketBooking } from "./legacyTicketBooking";

const TEST_PASSWORD = "TestPassword123!";

export async function signupUser(baseUrl: string, email: string, fullName: string, userType: "exhibitor" | "visitor" = "exhibitor") {
  const signup = await fetch(`${baseUrl}/api/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `phase21b-fixture:${email}` }, body: JSON.stringify({ email, password: TEST_PASSWORD, fullName, userType }) }).then((r) => r.json());
  assert.ok(signup.token, `signup must succeed for ${email}: ${JSON.stringify(signup)}`);
  return { userId: signup.user.id as string, token: signup.token as string };
}

export async function selectStall(baseUrl: string, exhibitorToken: string, participationId: string, stallId: string) {
  const res = await fetch(`${baseUrl}/api/exhibitor/participations/${participationId}/stall`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${exhibitorToken}` }, body: JSON.stringify({ stallId }) });
  return { status: res.status, body: await res.json() };
}

export async function initiatePayment(baseUrl: string, exhibitorToken: string, participationId: string) {
  const res = await fetch(`${baseUrl}/api/exhibitor/participations/${participationId}/payment`, { method: "POST", headers: { Authorization: `Bearer ${exhibitorToken}` } });
  return { status: res.status, body: await res.json() };
}

export async function mockComplete(baseUrl: string, token: string, paymentId: string, outcome: "success" | "failure") {
  const res = await fetch(`${baseUrl}/api/payments/${paymentId}/mock-complete`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ outcome }) });
  return { status: res.status, body: await res.json() };
}

export async function createTicketType(baseUrl: string, organizerToken: string, exhibitionId: string, price = 500) {
  const res = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/tickets`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizerToken}` }, body: JSON.stringify({ name: "Standard", price, quantity: 1000 }) });
  const body = await res.json();
  assert.equal(res.status, 201, JSON.stringify(body));
  return body.ticket.id as string;
}

/**
 * Seeds a legacy ticket booking for the signed-in buyer (see helpers/legacyTicketBooking.ts: tickets are bought through
 * the Event checkout now, and these suites test what happens to bookings that already exist). Same return shape as the
 * old HTTP helper. A repeated idempotency key for the same buyer returns the original booking, like the old endpoint.
 */
export async function bookTicket(baseUrl: string, buyerToken: string, exhibitionId: string, ticketTypeId: string, attendeeEmail: string, idempotencyKey?: string) {
  const me = await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${buyerToken}` } }).then((r) => r.json());
  const buyerUserId = (me.user?.id ?? me.id) as string;
  if (idempotencyKey) {
    const existing = await prisma.ticketBooking.findFirst({ where: { buyerUserId, idempotencyKey }, include: { payment: true } });
    if (existing) return { status: 200, body: { booking: existing, payment: existing.payment, order: null, replayed: true } };
  }
  const created = await createLegacyTicketBooking({ buyerUserId, exhibitionId, ticketTypeId, attendeeName: "Phase21B Visitor", attendeeEmail, idempotencyKey });
  return { status: 201, body: { booking: created.booking, payment: created.payment, order: created.order } };
}

export async function lookupTicketAsExhibitor(baseUrl: string, exhibitorToken: string, qrCode: string) {
  const res = await fetch(`${baseUrl}/api/exhibitor/scanner/lookup/${encodeURIComponent(qrCode)}`, { headers: { Authorization: `Bearer ${exhibitorToken}` } });
  return { status: res.status, body: await res.json() };
}

export async function checkInAsExhibitor(baseUrl: string, exhibitorToken: string, bookingId: string, force = false) {
  const res = await fetch(`${baseUrl}/api/exhibitor/scanner/tickets/${bookingId}/check-in`, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${exhibitorToken}` }, body: JSON.stringify(force ? { force } : {}) });
  return { status: res.status, body: await res.json() };
}

export async function cleanupOrphanPayments() {
  const orphans = await prisma.payment.findMany({ where: { ticketBooking: { is: null }, stallBooking: { is: null }, eventTicketOrder: { is: null }, createdAt: { lt: new Date(Date.now() - 30_000) } }, select: { id: true } });
  if (orphans.length === 0) return;
  const ids = orphans.map((o) => o.id);
  // Refunds point at their payment, so they go first (a plan or banner payment can have one).
  await prisma.refund.deleteMany({ where: { paymentId: { in: ids } } });
  await prisma.payment.deleteMany({ where: { id: { in: ids } } });
}
