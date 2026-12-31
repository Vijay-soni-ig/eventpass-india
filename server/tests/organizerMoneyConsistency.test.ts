import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { formatIstDateTime } from "../src/lib/csv";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
  await prisma.refund.deleteMany({ where: { payment: { eventTicketOrder: { eventId: { in: eventIds } } } } });
  await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
  await cleanupOrganizers(organizerIds);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await stop();
});

test("a failed refund stops being an alert once a retry succeeded, but stays while nothing settled it", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "money-alert", ts);
  organizerIds.push(organizer.organizerId);
  const event = await prisma.event.create({
    data: { organizerId: organizer.organizerId, ownerId: organizer.userId, title: `Money alert ${ts}`, eventType: "CONFERENCE", status: "PUBLISHED", visibility: "public", startDate: new Date(Date.now() + 30 * 86400000) },
  });
  eventIds.push(event.id);
  const buyer = await prisma.user.create({ data: { email: `money-buyer-${ts}@example.com`, passwordHash: "unused", fullName: "Buyer", userType: "visitor" } });
  userIds.push(buyer.id);
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const payment = await prisma.payment.create({
    data: { amount: 500, baseAmount: 500, organizerAmount: 500, refundedAmount: 0, currency: "INR", provider: "mock", status: "paid", pricingVersion: { connect: { id: pricingVersion.id } } },
  });
  await prisma.eventTicketOrder.create({ data: { eventId: event.id, userId: buyer.id, paymentId: payment.id, quantity: 1, subtotal: 500, totalAmount: 500, currency: "INR", status: "PAID" } });
  const failed = await prisma.refund.create({
    data: { paymentId: payment.id, amount: 500, status: "FAILED", reason: "CUSTOMER_REQUEST", idempotencyKey: `money-1-${ts}`, provider: "mock", failureReason: "gateway down" },
  });

  const items = async () =>
    ((await (await fetch(`${baseUrl}/api/organizer/analytics/attention`, { headers: { Authorization: `Bearer ${organizer.token}` } })).json()) as { items: { id: string }[] }).items.map((i) => i.id);

  assert.ok((await items()).includes("failed-refunds"), "an unsettled failed refund is flagged");
  await prisma.refund.create({
    data: { paymentId: payment.id, amount: 500, status: "SUCCEEDED", reason: "CUSTOMER_REQUEST", idempotencyKey: `money-2-${ts}`, provider: "mock" },
  });
  assert.ok(!(await items()).includes("failed-refunds"), "a later successful retry clears the alert");
  void failed;
});

test("exhibition ticket form rejects blank names, absurd tax, 3-decimal and huge prices", async () => {
  const organizer = await bootstrapOrganizer(baseUrl, "money-ticket", ts);
  organizerIds.push(organizer.organizerId);
  const post = (body: unknown) =>
    fetch(`${baseUrl}/api/exhibitions/${organizer.firstExhibitionId}/tickets`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${organizer.token}` },
      body: JSON.stringify(body),
    });
  const ok = { name: "General", price: 100, quantity: 10, taxPercent: 18 };
  assert.equal((await post({ ...ok, name: "   " })).status, 400);
  assert.equal((await post({ ...ok, taxPercent: 900 })).status, 400);
  assert.equal((await post({ ...ok, price: 10.123 })).status, 400);
  assert.equal((await post({ ...ok, price: 1e12 })).status, 400);
  assert.equal((await post(ok)).status, 201);
});

test("CSV times are Indian time in a readable form", () => {
  assert.equal(formatIstDateTime(new Date("2026-12-31T12:25:00Z")), "2026-12-31 17:55");
  assert.equal(formatIstDateTime(new Date("2026-12-31T18:35:00Z")), "2027-01-01 00:05");
  assert.equal(formatIstDateTime(null), "");
});
