import assert from "node:assert/strict";
import { test, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { MockPaymentProvider } from "../src/lib/payments/mock";
import { findStuckPayments, listFlaggedStuckPayments, runStuckPaymentCheck } from "../src/lib/stuckPayments";

/** A payment captured at the gateway but still open here is found, flagged once, and never marked paid by the check. */
const ts = Date.now();
const ids: string[] = [];
const original = MockPaymentProvider.prototype.fetchOrderPayments;

after(async () => {
  MockPaymentProvider.prototype.fetchOrderPayments = original;
  await prisma.auditLog.deleteMany({ where: { entityId: { in: ids }, action: "payment.stuck_detected" } });
  await prisma.payment.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

async function openPayment(label: string, ageMinutes: number, status: "created" | "pending" | "paid" | "failed" = "pending") {
  const payment = await prisma.payment.create({
    data: {
      amount: 500, currency: "INR", provider: "razorpay", providerOrderId: `order_stuck_${label}_${ts}`, status,
      baseAmount: 500, organizerAmount: 500, pricingVersionId: "pv-legacy-unversioned",
      createdAt: new Date(Date.now() - ageMinutes * 60_000),
    },
  });
  ids.push(payment.id);
  return payment;
}

test("a captured payment still open here is flagged once; recent, uncaptured and paid ones are left alone", async () => {
  const stuck = await openPayment("stuck", 90);
  const recent = await openPayment("recent", 5);
  const abandoned = await openPayment("abandoned", 90);
  const paid = await openPayment("paid", 90, "paid");

  MockPaymentProvider.prototype.fetchOrderPayments = async function (orderId: string) {
    if (orderId.startsWith("order_stuck_stuck") || orderId.startsWith("order_stuck_recent") || orderId.startsWith("order_stuck_paid")) {
      return [{ providerPaymentId: `pay_${orderId}`, providerOrderId: orderId, status: "captured", amount: 500, currency: "INR", raw: {} }];
    }
    return [{ providerPaymentId: `pay_${orderId}`, providerOrderId: orderId, status: "failed", amount: 500, currency: "INR", raw: {} }];
  };

  const found = (await findStuckPayments()).filter((item) => ids.includes(item.paymentId));
  assert.deepEqual(found.map((item) => item.paymentId), [stuck.id]);

  assert.ok((await runStuckPaymentCheck()) >= 1);
  assert.equal(await runStuckPaymentCheck(), 0, "flagged once only");
  const after = await prisma.payment.findUniqueOrThrow({ where: { id: stuck.id } });
  assert.equal(after.status, "pending", "the check never marks money as paid");
  assert.ok((after.metadata as { stuck?: unknown } | null)?.stuck);
  assert.ok((await listFlaggedStuckPayments()).some((row) => row.id === stuck.id));
  assert.ok(!(await listFlaggedStuckPayments()).some((row) => row.id === recent.id || row.id === abandoned.id || row.id === paid.id));

  // Once the normal path confirms it, it leaves the list.
  await prisma.payment.update({ where: { id: stuck.id }, data: { status: "paid" } });
  assert.ok(!(await listFlaggedStuckPayments()).some((row) => row.id === stuck.id));
});

test("a payment marked failed here whose retry was captured at the gateway is flagged", async () => {
  const retried = await openPayment("stuck-retry", 90, "failed");
  const reallyFailed = await openPayment("dead", 90, "failed");
  MockPaymentProvider.prototype.fetchOrderPayments = async function (orderId: string) {
    if (orderId.startsWith("order_stuck_stuck-retry")) {
      return [
        { providerPaymentId: `pay_a_${orderId}`, providerOrderId: orderId, status: "failed", amount: 500, currency: "INR", raw: {} },
        { providerPaymentId: `pay_b_${orderId}`, providerOrderId: orderId, status: "captured", amount: 500, currency: "INR", raw: {} },
      ];
    }
    return [{ providerPaymentId: `pay_${orderId}`, providerOrderId: orderId, status: "failed", amount: 500, currency: "INR", raw: {} }];
  };
  const found = (await findStuckPayments()).filter((item) => ids.includes(item.paymentId));
  assert.deepEqual(found.map((item) => item.paymentId), [retried.id]);
  await runStuckPaymentCheck();
  assert.ok((await listFlaggedStuckPayments()).some((row) => row.id === retried.id));
  assert.ok(!(await listFlaggedStuckPayments()).some((row) => row.id === reallyFailed.id));
  const stuck = retried;
  await prisma.payment.update({ where: { id: stuck.id }, data: { status: "paid" } });
  assert.ok(!(await listFlaggedStuckPayments()).some((row) => row.id === stuck.id));
});
