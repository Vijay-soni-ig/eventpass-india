import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { LedgerError, getOrganizerBalance, postRefundDebit, postSaleCredit, requestPayout } from "../src/lib/organizerLedger";
import { recordProviderDispute } from "../src/lib/paymentDisputes";

const ts = Date.now();
const organizerIds: string[] = [];
let pricingVersionId: string;
let originalSettings: { managedPaymentsEnabled: boolean; payoutHoldDays: number } | null = null;

before(async () => {
  originalSettings = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { managedPaymentsEnabled: true, payoutHoldDays: true } });
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { managedPaymentsEnabled: true, payoutHoldDays: 0 }, create: { id: "singleton", managedPaymentsEnabled: true, payoutHoldDays: 0 } });
  pricingVersionId = (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id;
});

after(async () => {
  try {
    if (originalSettings) await prisma.platformSettings.update({ where: { id: "singleton" }, data: originalSettings });
    // No row before: remove ours, or the switch stays on for every test file after this one.
    else await prisma.platformSettings.deleteMany({ where: { id: "singleton" } });
    const payments = { payment: { collectedForOrganizerId: { in: organizerIds } } };
    await prisma.paymentDispute.deleteMany({ where: payments });
    await prisma.organizerLedgerEntry.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.organizerPayout.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.refund.deleteMany({ where: payments });
    await prisma.payment.deleteMany({ where: { collectedForOrganizerId: { in: organizerIds } } });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
  } finally {
    await prisma.$disconnect();
  }
});

/** A paid ₹1,000 payment of which ₹900 is the organizer's, already credited and released. */
async function paidSale(label: string) {
  const organizer = await prisma.organizer.create({ data: { name: `Dispute ${label} ${ts}`, paymentCollectionMode: "PLATFORM_MANAGED" } });
  organizerIds.push(organizer.id);
  const payment = await prisma.payment.create({
    data: { amount: 1000, baseAmount: 1000, organizerAmount: 900, platformFeeAmount: 100, platformRevenueAmount: 100, status: "paid", provider: "mock", pricingVersionId, collectedForOrganizerId: organizer.id },
  });
  await postSaleCredit(prisma, payment.id);
  return { organizer, payment };
}

const dispute = (id: string, status: string, amount?: number) => ({ providerDisputeId: id, status, amount });

test("a lost dispute takes the organizer's share of the disputed amount out of their balance, once", async () => {
  const { organizer, payment } = await paidSale("lost");
  assert.equal((await getOrganizerBalance(organizer.id)).available, 900);

  await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-lost-${ts}`, "created", 1000) });
  assert.equal((await getOrganizerBalance(organizer.id)).available, 0, "an open dispute holds the disputed share, without debiting it");
  assert.equal(await prisma.organizerLedgerEntry.count({ where: { organizerId: organizer.id, type: "ADJUSTMENT" } }), 0);

  await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-lost-${ts}`, "lost", 1000) });
  await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-lost-${ts}`, "lost", 1000) }); // replayed webhook
  assert.equal((await getOrganizerBalance(organizer.id)).available, 0);
  const entries = await prisma.organizerLedgerEntry.findMany({ where: { organizerId: organizer.id, note: "Card dispute lost" } });
  assert.equal(entries.length, 1);
  assert.equal(Number(entries[0].amount), -900);
});

test("a won dispute costs the organizer nothing, and a late 'won' cannot undo a loss", async () => {
  const won = await paidSale("won");
  await recordProviderDispute({ paymentId: won.payment.id, provider: "mock", dispute: dispute(`d-won-${ts}`, "created", 1000) });
  await recordProviderDispute({ paymentId: won.payment.id, provider: "mock", dispute: dispute(`d-won-${ts}`, "won", 1000) });
  assert.equal((await getOrganizerBalance(won.organizer.id)).available, 900);

  const lost = await paidSale("lost-then-won");
  await recordProviderDispute({ paymentId: lost.payment.id, provider: "mock", dispute: dispute(`d-lw-${ts}`, "lost", 1000) });
  const after = await recordProviderDispute({ paymentId: lost.payment.id, provider: "mock", dispute: dispute(`d-lw-${ts}`, "won", 1000) });
  assert.equal(after?.status, "LOST");
  assert.equal((await getOrganizerBalance(lost.organizer.id)).available, 0);
});

test("a partly disputed payment takes a proportional share", async () => {
  const { organizer, payment } = await paidSale("partial");
  await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-part-${ts}`, "lost", 500) });
  assert.equal((await getOrganizerBalance(organizer.id)).available, 450);
});

test("refund and lost dispute together never take more than the organizer's share", async () => {
  const { organizer, payment } = await paidSale("both");
  const refund = await prisma.refund.create({ data: { paymentId: payment.id, amount: 1000, status: "SUCCEEDED", reason: "CUSTOMER_REQUEST", idempotencyKey: `t-both-${ts}`, provider: "mock" } });
  await postRefundDebit(prisma, refund.id);
  assert.equal((await getOrganizerBalance(organizer.id)).available, 0);
  await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-both-${ts}`, "lost", 1000) });
  assert.equal((await getOrganizerBalance(organizer.id)).available, 0, "no second debit on a payment already refunded in full");
});

test("a dispute on a payment the organizer collected themselves never touches the ledger", async () => {
  const organizer = await prisma.organizer.create({ data: { name: `Dispute own ${ts}` } });
  organizerIds.push(organizer.id);
  const payment = await prisma.payment.create({
    data: { amount: 1000, baseAmount: 1000, organizerAmount: 900, platformFeeAmount: 100, platformRevenueAmount: 100, status: "paid", provider: "mock", pricingVersionId, collectedForOrganizerId: null },
  });
  try {
    await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-own-${ts}`, "lost", 1000) });
    assert.equal(await prisma.organizerLedgerEntry.count({ where: { paymentId: payment.id } }), 0);
  } finally {
    await prisma.paymentDispute.deleteMany({ where: { paymentId: payment.id } });
    await prisma.payment.delete({ where: { id: payment.id } });
  }
});

test("an open dispute holds the organizer's share until it is decided, and a payout cannot take it", async () => {
  const { organizer, payment } = await paidSale("hold");
  await prisma.platformSettings.update({ where: { id: "singleton" }, data: { minimumPayoutAmount: 100 } });
  assert.equal((await getOrganizerBalance(organizer.id)).available, 900);

  await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-hold-${ts}`, "created", 1000) });
  let balance = await getOrganizerBalance(organizer.id);
  assert.equal(balance.disputeHold, 900);
  assert.equal(balance.available, 0, "the disputed share is held back");
  await organizerReady(organizer.id);
  await assert.rejects(() => requestPayout({ organizerId: organizer.id, userId: null, amount: 200 }), (error: unknown) => error instanceof LedgerError && error.code === "INSUFFICIENT_BALANCE");

  // Won: the hold is released and the money is payable again.
  await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-hold-${ts}`, "won", 1000) });
  balance = await getOrganizerBalance(organizer.id);
  assert.equal(balance.disputeHold, 0);
  assert.equal(balance.available, 900);
});

test("a part-disputed payment holds only that share, and a lost dispute turns the hold into the debit", async () => {
  const { organizer, payment } = await paidSale("hold-part");
  await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-hp-${ts}`, "created", 500) });
  let balance = await getOrganizerBalance(organizer.id);
  assert.equal(balance.disputeHold, 450);
  assert.equal(balance.available, 450);
  await recordProviderDispute({ paymentId: payment.id, provider: "mock", dispute: dispute(`d-hp-${ts}`, "lost", 500) });
  balance = await getOrganizerBalance(organizer.id);
  assert.equal(balance.disputeHold, 0);
  assert.equal(balance.available, 450, "the held money is now the debit, not taken twice");
});

async function organizerReady(organizerId: string) {
  await prisma.organizer.update({ where: { id: organizerId }, data: { kycStatus: "verified" } });
  await prisma.organizerPayoutAccount.upsert({
    where: { organizerId },
    update: { verifiedAt: new Date() },
    create: { organizerId, accountHolderName: "Hold Test", accountNumberEncrypted: "x", accountNumberLast4: "0001", ifsc: "HDFC0001234", verifiedAt: new Date() },
  });
}
