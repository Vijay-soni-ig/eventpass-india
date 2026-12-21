import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import {
  LedgerError,
  cancelPayout,
  getOrganizerBalance,
  isManagedCollection,
  markPayoutPaid,
  postRefundDebit,
  postSaleCredit,
  rejectPayout,
  releaseDate,
  settlementDays,
  requestPayout,
  runAutoPayouts,
} from "../src/lib/organizerLedger";
import { paidOrderOptions, resolveCheckoutAccount } from "../src/lib/paymentAccounts";
import { finalizeRefundSuccess } from "../src/lib/refundService";
import { encryptSecret } from "../src/lib/paymentAccounts";

const ts = Date.now();
const organizerIds: string[] = [];
let originalSettings: { managedPaymentsEnabled: boolean; payoutHoldDays: number; minimumPayoutAmount: unknown } | null = null;
let pricingVersionId: string;

async function setSettings(data: { managedPaymentsEnabled?: boolean; payoutHoldDays?: number; minimumPayoutAmount?: number }) {
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: data, create: { id: "singleton", ...data } });
}

before(async () => {
  originalSettings = await prisma.platformSettings.findUnique({
    where: { id: "singleton" },
    select: { managedPaymentsEnabled: true, payoutHoldDays: true, minimumPayoutAmount: true },
  });
  pricingVersionId = (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id;
});

after(async () => {
  try {
    if (originalSettings) {
      await prisma.platformSettings.update({
        where: { id: "singleton" },
        data: { managedPaymentsEnabled: originalSettings.managedPaymentsEnabled, payoutHoldDays: originalSettings.payoutHoldDays, minimumPayoutAmount: Number(originalSettings.minimumPayoutAmount) },
      });
    } else {
      await prisma.platformSettings.deleteMany({ where: { id: "singleton" } });
    }
    // The ledger is append-only in the app; tests clean up their own rows directly.
    await prisma.organizerLedgerEntry.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.organizerPayout.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.refund.deleteMany({ where: { payment: { collectedForOrganizerId: { in: organizerIds } } } });
    await prisma.payment.deleteMany({ where: { collectedForOrganizerId: { in: organizerIds } } });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
  } finally {
    await prisma.$disconnect();
  }
});

async function newOrganizer(label: string, managed = true, withBank = true) {
  const organizer = await prisma.organizer.create({
    data: {
      name: `Ledger ${label} ${ts}`,
      paymentCollectionMode: managed ? "PLATFORM_MANAGED" : "OWN_GATEWAY",
      kycStatus: "verified",
      ...(withBank
        ? { payoutAccount: { create: { accountHolderName: "Test Holder", accountNumberEncrypted: encryptSecret("123456789012"), accountNumberLast4: "9012", ifsc: "HDFC0001234", verifiedAt: new Date(), bankName: "HDFC" } } }
        : {}),
    },
  });
  organizerIds.push(organizer.id);
  return organizer;
}

/** A paid payment of ₹1,000 of which ₹900 is the organizer's. */
async function newPayment(organizerId: string | null, status: "paid" | "created" = "paid") {
  return prisma.payment.create({
    data: {
      amount: 1000,
      baseAmount: 1000,
      organizerAmount: 900,
      platformFeeAmount: 100,
      platformRevenueAmount: 100,
      status,
      provider: "mock",
      pricingVersionId,
      collectedForOrganizerId: organizerId,
    },
  });
}

async function newRefund(paymentId: string, amount: number) {
  return prisma.refund.create({
    data: { paymentId, amount, status: "PROCESSING", reason: "CUSTOMER_REQUEST", idempotencyKey: `t-${paymentId}-${amount}-${Math.random()}`, provider: "mock" },
  });
}

test("managed collection needs both the platform switch and the organizer's choice", async () => {
  const managed = await newOrganizer("switch", true);
  const own = await newOrganizer("switch-own", false);
  await setSettings({ managedPaymentsEnabled: false });
  assert.equal(await isManagedCollection(managed.id), false);
  await setSettings({ managedPaymentsEnabled: true });
  assert.equal(await isManagedCollection(managed.id), true);
  assert.equal(await isManagedCollection(own.id), false);
});

test("a managed organizer can sell without their own gateway, and the payment is marked as collected for them", async () => {
  await setSettings({ managedPaymentsEnabled: true });
  const org = await newOrganizer("gate", true, false);
  const resolved = await resolveCheckoutAccount(org.id);
  assert.equal(resolved.paymentAccountId, null);
  assert.equal(resolved.collectedForOrganizerId, org.id);
  assert.equal((await paidOrderOptions(org.id)).gateway, true);

  await setSettings({ managedPaymentsEnabled: false });
  const off = await resolveCheckoutAccount(org.id).catch(() => null);
  // Outside production the platform gateway still answers, but it is never collected "for" the organizer.
  assert.equal(off?.collectedForOrganizerId ?? null, null);
});

test("a sale credits the organizer's share once, as pending until the hold passes", async () => {
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 3 });
  const org = await newOrganizer("sale");
  const payment = await newPayment(org.id);
  await postSaleCredit(prisma, payment.id);
  await postSaleCredit(prisma, payment.id); // a replayed webhook
  const entries = await prisma.organizerLedgerEntry.findMany({ where: { organizerId: org.id } });
  assert.equal(entries.length, 1);
  assert.equal(Number(entries[0].amount), 900);
  const balance = await getOrganizerBalance(org.id);
  assert.equal(balance.available, 0);
  assert.equal(balance.pending, 900);
  assert.ok(balance.nextReleaseAt && balance.nextReleaseAt.getTime() > Date.now());
});

test("payments not collected for an organizer never reach the ledger", async () => {
  const org = await newOrganizer("none");
  const own = await newPayment(null);
  await postSaleCredit(prisma, own.id);
  assert.equal(await prisma.organizerLedgerEntry.count({ where: { paymentId: own.id } }), 0);
  assert.equal((await getOrganizerBalance(org.id)).pending, 0);
  await prisma.payment.delete({ where: { id: own.id } });
});

test("a release date waits for the end of the event plus the hold", () => {
  const now = new Date("2030-01-01T00:00:00Z");
  assert.equal(releaseDate(new Date("2030-01-10T00:00:00Z"), 3, now).toISOString(), "2030-01-14T00:00:00.000Z");
  // an event that is over, or has no date, releases after the hold from now
  assert.equal(releaseDate(new Date("2029-12-01T00:00:00Z"), 3, now).toISOString(), "2030-01-04T00:00:00.000Z");
  assert.equal(releaseDate(null, 0, now).toISOString(), now.toISOString());
});

test("refunds take back the organizer's share in proportion, and exactly all of it by the last one", async () => {
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 0 });
  const org = await newOrganizer("refund");
  const payment = await newPayment(org.id);
  await postSaleCredit(prisma, payment.id);

  const first = await newRefund(payment.id, 333.33);
  await finalizeRefundSuccess(first.id);
  await finalizeRefundSuccess(first.id); // a duplicate webhook
  let balance = await getOrganizerBalance(org.id);
  assert.equal(balance.available, 600); // 900 - 300 (333.33 / 1000 of 900, rounded)

  const rest = await newRefund(payment.id, 666.67);
  await finalizeRefundSuccess(rest.id);
  balance = await getOrganizerBalance(org.id);
  assert.equal(balance.available, 0);
  assert.equal(await prisma.organizerLedgerEntry.count({ where: { paymentId: payment.id, type: "REFUND" } }), 2);
});

test("a refund before the hold passes stays inside the pending amount", async () => {
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 5 });
  const org = await newOrganizer("refund-pending");
  const payment = await newPayment(org.id);
  await postSaleCredit(prisma, payment.id);
  const refund = await newRefund(payment.id, 1000);
  await finalizeRefundSuccess(refund.id);
  const balance = await getOrganizerBalance(org.id);
  assert.equal(balance.available, 0);
  assert.equal(balance.pending, 0);
});

test("payout requests are checked: switch, mode, bank account, minimum and balance", async () => {
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 });
  const org = await newOrganizer("payout-rules");
  const payment = await newPayment(org.id);
  await postSaleCredit(prisma, payment.id);

  const codeOf = async (promise: Promise<unknown>) => promise.then(() => "OK", (e: unknown) => (e instanceof LedgerError ? e.code : String(e)));
  assert.equal(await codeOf(requestPayout({ organizerId: org.id, userId: null, amount: 0 })), "INVALID_AMOUNT");
  assert.equal(await codeOf(requestPayout({ organizerId: org.id, userId: null, amount: 100 })), "BELOW_MINIMUM");
  assert.equal(await codeOf(requestPayout({ organizerId: org.id, userId: null, amount: 901 })), "INSUFFICIENT_BALANCE");

  const noBank = await newOrganizer("no-bank", true, false);
  assert.equal(await codeOf(requestPayout({ organizerId: noBank.id, userId: null, amount: 600 })), "NO_PAYOUT_ACCOUNT");
  const notManaged = await newOrganizer("not-managed", false);
  assert.equal(await codeOf(requestPayout({ organizerId: notManaged.id, userId: null, amount: 600 })), "NOT_MANAGED");

  await setSettings({ managedPaymentsEnabled: false });
  assert.equal(await codeOf(requestPayout({ organizerId: org.id, userId: null, amount: 600 })), "MANAGED_PAYMENTS_OFF");
});

test("a payout holds the money at once; paid keeps it out, rejected and cancelled give it back", async () => {
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 });
  const org = await newOrganizer("payout-flow");
  await postSaleCredit(prisma, (await newPayment(org.id)).id);

  const first = await requestPayout({ organizerId: org.id, userId: null, amount: 600 });
  assert.deepEqual(first.destination, { accountHolderName: "Test Holder", accountNumberMasked: "XXXXXX9012", ifsc: "HDFC0001234", bankName: "HDFC" });
  let balance = await getOrganizerBalance(org.id);
  assert.equal(balance.available, 300);
  assert.equal(balance.requested, 600);

  await markPayoutPaid({ payoutId: first.id, adminUserId: "admin-1", bankReference: "UTR123" });
  balance = await getOrganizerBalance(org.id);
  assert.equal(balance.paidOut, 600);
  assert.equal(balance.requested, 0);
  assert.equal(balance.available, 300);
  await assert.rejects(markPayoutPaid({ payoutId: first.id, adminUserId: "admin-1", bankReference: "UTR123" }), { code: "PAYOUT_NOT_OPEN" });

  await postSaleCredit(prisma, (await newPayment(org.id)).id); // available is now 1,200
  const second = await requestPayout({ organizerId: org.id, userId: null, amount: 700 });
  await rejectPayout({ payoutId: second.id, adminUserId: "admin-1", reason: "Bank details look wrong" });
  assert.equal((await getOrganizerBalance(org.id)).available, 1200);

  const third = await requestPayout({ organizerId: org.id, userId: null, amount: 700 });
  await assert.rejects(cancelPayout({ payoutId: third.id, organizerId: "someone-else", userId: "u" }), { code: "PAYOUT_NOT_FOUND" });
  await cancelPayout({ payoutId: third.id, organizerId: org.id, userId: "u" });
  assert.equal((await getOrganizerBalance(org.id)).available, 1200);
  assert.equal((await prisma.organizerPayout.findUniqueOrThrow({ where: { id: third.id } })).status, "CANCELLED");
});

test("two payout requests at the same moment cannot take more than the balance", async () => {
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 });
  const org = await newOrganizer("payout-race");
  await postSaleCredit(prisma, (await newPayment(org.id)).id); // 900 available
  const results = await Promise.allSettled([
    requestPayout({ organizerId: org.id, userId: null, amount: 600 }),
    requestPayout({ organizerId: org.id, userId: null, amount: 600 }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await getOrganizerBalance(org.id)).available, 300);
});

test("refunds after a payout can take the balance below zero, and later sales settle it", async () => {
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 });
  const org = await newOrganizer("negative");
  const payment = await newPayment(org.id);
  await postSaleCredit(prisma, payment.id);
  const payout = await requestPayout({ organizerId: org.id, userId: null, amount: 900 });
  await markPayoutPaid({ payoutId: payout.id, adminUserId: "a", bankReference: "UTR1" });
  const refund = await newRefund(payment.id, 1000);
  await finalizeRefundSuccess(refund.id);
  assert.equal((await getOrganizerBalance(org.id)).available, -900);
  await postSaleCredit(prisma, (await newPayment(org.id)).id);
  assert.equal((await getOrganizerBalance(org.id)).available, 0);
  // postRefundDebit on an unknown refund is a no-op
  await postRefundDebit(prisma, "missing-refund");
});

test("the weekly run asks for the whole balance once a week, only for organizers who opted in", async () => {
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 });
  const optedIn = await newOrganizer("weekly-on");
  const optedOut = await newOrganizer("weekly-off");
  const small = await newOrganizer("weekly-small");
  for (const org of [optedIn, optedOut]) await postSaleCredit(prisma, (await newPayment(org.id)).id); // 900 each
  await prisma.organizer.updateMany({ where: { id: { in: [optedIn.id, small.id] } }, data: { autoPayoutEnabled: true } });
  // The small one has 900 too, but then asks for most of it by hand, leaving less than the minimum.
  await postSaleCredit(prisma, (await newPayment(small.id)).id);
  await requestPayout({ organizerId: small.id, userId: null, amount: 600 });

  const now = new Date();
  await runAutoPayouts(now);
  const mine = await prisma.organizerPayout.findMany({ where: { organizerId: optedIn.id } });
  assert.equal(mine.length, 1);
  assert.equal(Number(mine[0].amount), 900);
  assert.equal(mine[0].automatic, true);
  assert.equal(mine[0].requestedByUserId, null);
  assert.equal((await getOrganizerBalance(optedIn.id)).available, 0);
  assert.equal(await prisma.organizerPayout.count({ where: { organizerId: optedOut.id } }), 0);
  assert.equal(await prisma.organizerPayout.count({ where: { organizerId: small.id, automatic: true } }), 0);

  // Running again, even after it is paid, does nothing until a week has passed.
  await markPayoutPaid({ payoutId: mine[0].id, adminUserId: "admin-1", bankReference: "UTR-W1" });
  await postSaleCredit(prisma, (await newPayment(optedIn.id)).id);
  await runAutoPayouts(new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000));
  assert.equal(await prisma.organizerPayout.count({ where: { organizerId: optedIn.id } }), 1);
  await runAutoPayouts(new Date(now.getTime() + 8 * 24 * 60 * 60 * 1000));
  assert.equal(await prisma.organizerPayout.count({ where: { organizerId: optedIn.id } }), 2);

  // Switch off: nothing happens.
  await setSettings({ managedPaymentsEnabled: false });
  assert.deepEqual(await runAutoPayouts(), { created: 0, skipped: 0, failed: 0 });
});


test("a payout needs a verified organizer and a bank account an admin has checked; changing the account starts over", async () => {
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 });
  const org = await newOrganizer("identity");
  await postSaleCredit(prisma, (await newPayment(org.id)).id);
  const ask = () => requestPayout({ organizerId: org.id, userId: null, amount: 600 });
  const codeOf = async () => (await ask().then(() => null, (error: LedgerError) => error.code));

  await prisma.organizer.update({ where: { id: org.id }, data: { kycStatus: "pending" } });
  assert.equal(await codeOf(), "ORGANIZER_NOT_VERIFIED");

  await prisma.organizer.update({ where: { id: org.id }, data: { kycStatus: "verified" } });
  await prisma.organizerPayoutAccount.update({ where: { organizerId: org.id }, data: { verifiedAt: null } });
  assert.equal(await codeOf(), "BANK_NOT_VERIFIED");

  await prisma.organizerPayoutAccount.update({ where: { organizerId: org.id }, data: { verifiedAt: new Date() } });
  assert.equal(await codeOf(), null, "verified organizer and bank account can request");

  // The weekly run asks for nothing on behalf of an unverified account.
  await setSettings({ managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 100 });
  const weekly = await newOrganizer("identity-weekly");
  await prisma.organizer.update({ where: { id: weekly.id }, data: { autoPayoutEnabled: true } });
  await postSaleCredit(prisma, (await newPayment(weekly.id)).id);
  await prisma.organizerPayoutAccount.update({ where: { organizerId: weekly.id }, data: { verifiedAt: null } });
  await runAutoPayouts();
  assert.equal(await prisma.organizerPayout.count({ where: { organizerId: weekly.id } }), 0);
});

test("money is not payable before the payment has settled to us, even when the event is long over", () => {
  const now = new Date("2030-01-01T00:00:00Z");
  // Event ended long ago, no hold: still waits the settlement days after the sale.
  assert.equal(releaseDate(new Date("2029-12-01T00:00:00Z"), 0, now, 3).toISOString(), "2030-01-04T00:00:00.000Z");
  // A later event is governed by the hold, which is already longer than the settlement wait.
  assert.equal(releaseDate(new Date("2030-01-10T00:00:00Z"), 3, now, 3).toISOString(), "2030-01-14T00:00:00.000Z");
  // Nothing set means 3 days, and 0 switches the wait off.
  assert.equal(settlementDays({} as NodeJS.ProcessEnv), 3);
  assert.equal(settlementDays({ PAYOUT_SETTLEMENT_DAYS: "0" } as unknown as NodeJS.ProcessEnv), 0);
  assert.equal(settlementDays({ PAYOUT_SETTLEMENT_DAYS: "bad" } as unknown as NodeJS.ProcessEnv), 3);
});
