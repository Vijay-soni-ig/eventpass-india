import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { randomUUID } from "node:crypto";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer } from "./helpers/entitlementFixtures";
import { prisma } from "../src/lib/prisma";
import { applyPaymentOutcome } from "../src/lib/paymentService";
import { expireStaleLegacyTicketBookings } from "../src/lib/legacyTicketBookingExpiry";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

async function visitor(name: string) {
  const email = `hold-${name}-${ts}@example.com`;
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `hold-${name}-${ts}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Hold ${name}`, userType: "visitor" }),
  }).then((r) => r.json());
  return { token: signup.token as string, email };
}

// Regression: an abandoned exhibition checkout (booking left "created" because
// the visitor closed the payment window) held its tickets for ever, so one
// visitor could make an event sold out without paying.
test("an abandoned unpaid exhibition booking stops holding stock after the hold window", async () => {
  const { firstExhibitionId } = await bootstrapOrganizer(baseUrl, "hold-expiry", ts);
  const ticketType = await prisma.ticketType.findFirstOrThrow({ where: { exhibitionId: firstExhibitionId } });
  await prisma.ticketType.update({ where: { id: ticketType.id }, data: { quantity: 1, price: 299 } });

  const book = (who: { token: string; email: string }) => fetch(`${baseUrl}/api/bookings/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${who.token}`, "Idempotency-Key": randomUUID() },
    body: JSON.stringify({ exhibitionId: firstExhibitionId, ticketTypeId: ticketType.id, quantity: 1, visitDate: day(2), attendeeName: "Hold", attendeeEmail: who.email }),
  });

  const first = await visitor("first");
  const second = await visitor("second");

  const abandonedRes = await book(first);
  assert.equal(abandonedRes.status, 201, await abandonedRes.clone().text());
  const abandoned = await abandonedRes.json();
  const abandonedId = abandoned.id ?? abandoned.booking?.id;
  assert.ok(abandonedId, "booking id returned");

  // While the hold is fresh, the last ticket is taken.
  const blocked = await book(second);
  assert.notEqual(blocked.status, 201, "a fresh unpaid hold still reserves the last ticket");

  // The visitor walked away 31 minutes ago.
  await prisma.ticketBooking.update({ where: { id: abandonedId }, data: { createdAt: new Date(Date.now() - 31 * 60_000) } });

  const freed = await book(second);
  assert.equal(freed.status, 201, await freed.text());

  const released = await prisma.ticketBooking.findUniqueOrThrow({ where: { id: abandonedId }, include: { payment: true } });
  assert.equal(released.paymentStatus, "cancelled");
  assert.equal(released.payment?.status, "cancelled");

  const audit = await prisma.auditLog.findFirst({ where: { action: "ticketBooking.holdExpired", entityId: abandonedId } });
  assert.ok(audit, "expiry is audited");

  // Running the job again changes nothing (idempotent).
  const again = await expireStaleLegacyTicketBookings({ ticketTypeId: ticketType.id });
  assert.equal(again.expiredCount, 0);

  // A capture the gateway reports late is refunded, never revives the booking.
  const late = await prisma.$transaction((tx) => applyPaymentOutcome(released.paymentId!, "paid", { providerPaymentId: `pay_late_${ts}` }, tx));
  assert.equal(late.applied, true);
  assert.equal((late as { requiresRefund?: boolean }).requiresRefund, true);
  const after = await prisma.ticketBooking.findUniqueOrThrow({ where: { id: abandonedId } });
  assert.equal(after.paymentStatus, "cancelled");
});
