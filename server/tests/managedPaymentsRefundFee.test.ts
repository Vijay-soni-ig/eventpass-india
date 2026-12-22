import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { getOrganizerBalance, postSaleCredit } from "../src/lib/organizerLedger";
import { finalizeRefundSuccess } from "../src/lib/refundService";
import { recordProviderDispute } from "../src/lib/paymentDisputes";

/** The payment fee Razorpay keeps on a refund is borne by the organizer (decided 22 December 2026). */

const ts = Date.now();
const organizerIds: string[] = [];
const ownPayments: string[] = [];
let pricingVersionId: string;
let original: { payoutHoldDays: number } | null = null;

before(async () => {
  pricingVersionId = (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id;
  original = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { payoutHoldDays: true } });
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { payoutHoldDays: 0 }, create: { id: "singleton", payoutHoldDays: 0 } });
});

after(async () => {
  try {
    if (original) await prisma.platformSettings.update({ where: { id: "singleton" }, data: original });
    else await prisma.platformSettings.deleteMany({ where: { id: "singleton" } });
    const payments = { OR: [{ collectedForOrganizerId: { in: organizerIds } }, { id: { in: ownPayments } }] };
    await prisma.organizerLedgerEntry.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.paymentDispute.deleteMany({ where: { payment: payments } });
    await prisma.refund.deleteMany({ where: { payment: payments } });
    await prisma.payment.deleteMany({ where: payments });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
  } finally {
    await prisma.$disconnect();
  }
});

/** A paid ticket sale. By default the organizer absorbs the fee: buyer pays 1,000, organizer is credited 976.40. */
async function sale(label: string, amounts = { amount: 1000, organizerAmount: 976.4, gatewayFeeAmount: 23.6 }, managed = true) {
  const organizer = await prisma.organizer.create({ data: { name: `Refund fee ${label} ${ts}`, paymentCollectionMode: "PLATFORM_MANAGED" } });
  organizerIds.push(organizer.id);
  const payment = await prisma.payment.create({
    data: { ...amounts, baseAmount: 1000, platformFeeAmount: 0, platformRevenueAmount: 0, status: "paid", provider: "mock", pricingVersionId, collectedForOrganizerId: managed ? organizer.id : null },
  });
  if (!managed) ownPayments.push(payment.id);
  await postSaleCredit(prisma, payment.id);
  return { organizerId: organizer.id, paymentId: payment.id };
}

async function refund(paymentId: string, amount: number, idempotencyKey = `fee-${randomUUID()}`) {
  const row = await prisma.refund.create({ data: { paymentId, amount, status: "PROCESSING", reason: "CUSTOMER_REQUEST", idempotencyKey, provider: "mock" } });
  await finalizeRefundSuccess(row.id);
  await finalizeRefundSuccess(row.id); // a duplicate webhook
}

const available = async (organizerId: string) => (await getOrganizerBalance(organizerId)).available;
const fees = async (paymentId: string) => (await prisma.organizerLedgerEntry.findMany({ where: { paymentId, type: "REFUND_FEE" }, orderBy: { createdAt: "asc" } })).map((e) => Number(e.amount));

test("a full refund leaves the organizer owing exactly the fee, whoever paid it at checkout", async () => {
  const absorbed = await sale("absorbed");
  await refund(absorbed.paymentId, 1000);
  assert.equal(await available(absorbed.organizerId), -23.6);

  // The buyer paid the fee on top: 1,024.17 charged, the organizer credited the full 1,000.
  const passedOn = await sale("passed-on", { amount: 1024.17, organizerAmount: 1000, gatewayFeeAmount: 24.17 });
  await refund(passedOn.paymentId, 1024.17);
  assert.equal(await available(passedOn.organizerId), -24.17);
  assert.deepEqual(await fees(passedOn.paymentId), [-24.17]);
});

test("part refunds take their part of the fee and add up to it exactly", async () => {
  const { organizerId, paymentId } = await sale("parts");
  await refund(paymentId, 333.33);
  await refund(paymentId, 333.34);
  assert.deepEqual(await fees(paymentId), [-7.87, -7.87]);
  await refund(paymentId, 333.33);
  assert.deepEqual(await fees(paymentId), [-7.87, -7.87, -7.86]);
  assert.equal(await available(organizerId), -23.6);
});

test("money that arrived too late and is sent back automatically does not cost the organizer the fee", async () => {
  const { organizerId, paymentId } = await sale("late");
  await refund(paymentId, 1000, `late-payment-compensation:${paymentId}`);
  assert.equal(await available(organizerId), 0);
});

test("no fee line for the organizer's own gateway, or when no fee was worked out", async () => {
  const own = await sale("own", undefined, false);
  await refund(own.paymentId, 1000);
  assert.deepEqual(await fees(own.paymentId), []);
  const free = await sale("no-fee", { amount: 1000, organizerAmount: 1000, gatewayFeeAmount: 0 });
  await refund(free.paymentId, 1000);
  assert.equal(await available(free.organizerId), 0);
});

test("the fee does not reduce what a lost or open dispute may take of the sale", async () => {
  const { organizerId, paymentId } = await sale("dispute");
  await refund(paymentId, 500); // 488.20 of the share and 11.80 of the fee; 476.40 left
  assert.equal(await available(organizerId), 476.4);
  const dispute = (status: string) => recordProviderDispute({ paymentId, provider: "mock", dispute: { providerDisputeId: `d-fee-${ts}`, status, amount: 1000 } });
  await dispute("created");
  assert.equal(await available(organizerId), -11.8);
  await dispute("lost");
  assert.equal(await available(organizerId), -11.8);
});
