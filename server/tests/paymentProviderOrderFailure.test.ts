import assert from "node:assert/strict";
import { test } from "node:test";
import { prisma } from "../src/lib/prisma";
import { createOrderForPayment } from "../src/lib/paymentService";
import { getPaymentProvider, resetPaymentProviderCache } from "../src/lib/payments";

test("provider order creation failure marks the persisted payment failed", async () => {
  const previousProvider = process.env.PAYMENT_PROVIDER;
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.PAYMENT_PROVIDER = "mock";
  if (!process.env.NODE_ENV) process.env.NODE_ENV = "test";
  resetPaymentProviderCache();

  const existingIds = new Set(
    (await prisma.payment.findMany({ where: { status: "failed", amount: { gt: 0 }, provider: "mock" }, select: { id: true } }))
      .map(({ id }) => id),
  );
  const createdPaymentIds: string[] = [];
  try {
    // The gateway is down: the payment row is written before it is asked. (A payment of zero never reaches a gateway.)
    getPaymentProvider().createOrder = async () => {
      throw new Error("Gateway unreachable");
    };
    await assert.rejects(
      () => createOrderForPayment({ baseAmount: 100, currency: "INR", organizerId: "no-organizer" }),
      /Gateway unreachable/,
    );

    const newFailedPayments = await prisma.payment.findMany({
      where: { status: "failed", amount: { gt: 0 }, provider: "mock" },
      orderBy: { createdAt: "desc" },
    });
    const failedPayment = newFailedPayments.find(({ id }) => !existingIds.has(id));
    assert.ok(failedPayment, "provider initialization failure must leave a durable failed payment row");
    createdPaymentIds.push(failedPayment.id);
    assert.equal(failedPayment.status, "failed");
    assert.equal(failedPayment.providerOrderId, null);
  } finally {
    if (createdPaymentIds.length) {
      await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } });
    }
    resetPaymentProviderCache();
    if (previousProvider === undefined) delete process.env.PAYMENT_PROVIDER;
    else process.env.PAYMENT_PROVIDER = previousProvider;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});
