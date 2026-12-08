import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { applyPaymentOutcome, createPaymentRecord } from "../src/lib/paymentService";
import { RefundError, requestRefund } from "../src/lib/refundService";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers, login } from "./helpers/entitlementFixtures";

// Regression tests for the small defects found in the 2026-12-08 bug hunt (BUG-06, 07, 08, 10, 14, 15).

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const categoryIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.eventCategory.deleteMany({ where: { id: { in: categoryIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

test("BUG-06: public exhibition responses do not expose the owner's internal user id", async () => {
  const org = await bootstrapOrganizer(baseUrl, "p3public", ts);
  organizerIds.push(org.organizerId);
  const detail = await fetch(`${baseUrl}/api/public/exhibitions/${org.firstExhibitionId}`).then((r) => r.json());
  assert.ok(detail.exhibition, JSON.stringify(detail));
  assert.equal("ownerId" in detail.exhibition, false);
  const list = await fetch(`${baseUrl}/api/public/exhibitions`).then((r) => r.json());
  assert.ok(Array.isArray(list.exhibitions));
  assert.ok(list.exhibitions.every((exhibition: Record<string, unknown>) => !("ownerId" in exhibition)));
});

test("BUG-07: a second full refund while the first is in progress says so instead of blaming the amount", async () => {
  const org = await bootstrapOrganizer(baseUrl, "p3refund", ts);
  organizerIds.push(org.organizerId);
  const { payment } = await createPaymentRecord({ baseAmount: 1000, organizerId: org.organizerId });
  await applyPaymentOutcome(payment.id, "paid", { providerPaymentId: `pay_p3_${ts}` });
  const first = await requestRefund({ paymentId: payment.id, reason: "ADMINISTRATIVE", idempotencyKey: `p3-first-${ts}`, requestedByUserId: org.userId });
  assert.equal(Number(first.refund.amount), Number(payment.amount));
  await assert.rejects(
    () => requestRefund({ paymentId: payment.id, reason: "ADMINISTRATIVE", idempotencyKey: `p3-second-${ts}`, requestedByUserId: org.userId }),
    (error: unknown) => {
      assert.ok(error instanceof RefundError);
      assert.equal(error.code, "EXCEEDS_REMAINING");
      assert.match(error.message, /already been refunded in full, or a refund .* in progress/i);
      return true;
    },
  );
});

test("BUG-10: event category names are unique regardless of letter case", async () => {
  const admin = await login(baseUrl, "platform.admin@eventpass.test");
  const create = (name: string, slug: string) =>
    fetch(`${baseUrl}/api/platform/event-categories`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${admin}` },
      body: JSON.stringify({ name, slug }),
    });
  const first = await create(`P3 Cat ${ts}`, `p3-cat-${ts}`);
  assert.equal(first.status, 201);
  categoryIds.push((await first.json()).category.id);
  const second = await create(`p3 cat ${ts}`, `p3-cat-two-${ts}`);
  assert.equal(second.status, 409);
  const other = await create(`P3 Other ${ts}`, `p3-other-${ts}`);
  assert.equal(other.status, 201);
  const otherId = (await other.json()).category.id as string;
  categoryIds.push(otherId);
  const rename = await fetch(`${baseUrl}/api/platform/event-categories/${otherId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${admin}` },
    body: JSON.stringify({ name: `P3 CAT ${ts}` }),
  });
  assert.equal(rename.status, 409);
});

test("BUG-14: push configuration reports 'not configured' as a normal answer", async () => {
  const org = await bootstrapOrganizer(baseUrl, "p3push", ts);
  organizerIds.push(org.organizerId);
  const previous = { pub: process.env.VAPID_PUBLIC_KEY, priv: process.env.VAPID_PRIVATE_KEY };
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  try {
    const response = await fetch(`${baseUrl}/api/notifications/push`, { headers: { Authorization: `Bearer ${org.token}` } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { enabled: false });
  } finally {
    if (previous.pub !== undefined) process.env.VAPID_PUBLIC_KEY = previous.pub;
    if (previous.priv !== undefined) process.env.VAPID_PRIVATE_KEY = previous.priv;
  }
});

test("BUG-15: unknown API routes answer with JSON, not an HTML error page", async () => {
  const response = await fetch(`${baseUrl}/api/this-route-does-not-exist`);
  assert.equal(response.status, 404);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await response.json(), { error: "Not found" });
});
