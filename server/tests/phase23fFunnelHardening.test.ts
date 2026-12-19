import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";
import { createExhibitionTicketOrder, deleteExhibitionTicketOrders } from "./helpers/exhibitionTicketOrder";

// Phase 23.1 — POST /api/payments/:id/verify is rate limited per user
// (see middleware/rateLimit.ts paymentVerifyRateLimit). This proves the limiter
// fires and does not interfere with a single legitimate verify attempt. (The
// legacy booking-creation limiter went away with POST /api/bookings/tickets.)

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const visitorUserIds: string[] = [];
const orderIds: string[] = [];

let org: Awaited<ReturnType<typeof bootstrapOrganizer>>;
let exhibitionId: string;
let ticketTypeId: string;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  org = await bootstrapOrganizer(baseUrl, "funnel", ts);
  organizerIds.push(org.organizerId);
  // Reuses bootstrapOrganizer's own first (already live+public) exhibition
  // rather than creating a second one — a fresh Starter-plan organizer only
  // allows one non-completed exhibition at a time (see the entitlement test
  // suite), and this file has no need for a second.
  exhibitionId = org.firstExhibitionId;

  const ticket = await fetch(`${baseUrl}/api/exhibitions/${exhibitionId}/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${org.token}` },
    body: JSON.stringify({ name: "General", price: 100, quantity: 500, visible: true }),
  }).then((r) => r.json());
  ticketTypeId = ticket.ticket.id;
});

after(async () => {
  try {
    await deleteExhibitionTicketOrders(orderIds);
    await prisma.auditLog.deleteMany({ where: { entityId: { in: organizerIds } } });
    await prisma.user.deleteMany({ where: { id: { in: visitorUserIds } } });
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

test("payment verification endpoint is rate-limited per user, keeping a single legitimate verify call unaffected", async () => {
  const visitor = await signupUser(baseUrl, `phase23f-verify-${ts}@example.com`, "Verify Booker", "visitor");
  visitorUserIds.push(visitor.userId);

  // A real priced ticket order awaiting payment, so /api/payments/:id/verify has a
  // real owned payment to target for the "single call" half of this test.
  const ticketOrder = await createExhibitionTicketOrder({
    buyerUserId: visitor.userId, exhibitionId, ticketTypeId, attendeeName: "Verify Booker",
    attendeeEmail: visitor.userId + "@example.com", quantity: 1,
  });
  orderIds.push(ticketOrder.order.id);
  const paymentId = ticketOrder.payment.id;
  const providerOrderId = ticketOrder.payment.providerOrderId ?? "order_x";

  // A single real verify attempt with a garbage signature must fail
  // signature verification (400), never be blocked by the limiter.
  const single = await fetch(`${baseUrl}/api/payments/${paymentId}/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${visitor.token}` },
    body: JSON.stringify({ providerOrderId, providerPaymentId: "pay_x", signature: "not-a-real-signature" }),
  });
  assert.notEqual(single.status, 429);

  const results: number[] = [];
  for (let i = 0; i < 32; i++) {
    const res = await fetch(`${baseUrl}/api/payments/${paymentId}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${visitor.token}` },
      body: JSON.stringify({ providerOrderId, providerPaymentId: "pay_x", signature: "not-a-real-signature" }),
    });
    results.push(res.status);
  }
  assert.ok(results.includes(429), `expected at least one 429 among: ${results.join(",")}`);
});
