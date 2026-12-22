import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { getOrganizerBalance, postSaleCredit, requestPayout } from "../src/lib/organizerLedger";
import { applyRazorpayXPayoutEvent, sendPayoutViaRazorpayX } from "../src/lib/organizerPayoutRail";
import { RazorpayXClient, RazorpayXError } from "../src/lib/payments/razorpayX";
import { recordProviderDispute } from "../src/lib/paymentDisputes";
import { finalizeRefundSuccess } from "../src/lib/refundService";
import { encryptSecret } from "../src/lib/paymentAccounts";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

/** Regression tests for the defects found in the managed-payments code review (December 2026). */

const ts = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const organizerIds: string[] = [];
let baseUrl: string;
let stop: () => Promise<void>;
let adminToken: string;
let ownerToken: string;
let pricingVersionId: string;
let original: { managedPaymentsEnabled: boolean; payoutHoldDays: number; minimumPayoutAmount: unknown } | null = null;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  adminToken = await login(baseUrl, "platform.admin@eventpass.test");
  ownerToken = await login(baseUrl, "org1.owner@eventpass.test");
  pricingVersionId = (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id;
  original = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { managedPaymentsEnabled: true, payoutHoldDays: true, minimumPayoutAmount: true } });
  const data = { managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 100 };
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: data, create: { id: "singleton", ...data } });
});

after(async () => {
  try {
    if (original) {
      await prisma.platformSettings.update({ where: { id: "singleton" }, data: { managedPaymentsEnabled: original.managedPaymentsEnabled, payoutHoldDays: original.payoutHoldDays, minimumPayoutAmount: Number(original.minimumPayoutAmount) } });
    } else {
      await prisma.platformSettings.deleteMany({ where: { id: "singleton" } });
    }
    const ours = { organizerId: { in: organizerIds } };
    const payments = { payment: { collectedForOrganizerId: { in: organizerIds } } };
    await prisma.organizerLedgerEntry.deleteMany({ where: ours });
    await prisma.organizerPayout.deleteMany({ where: ours });
    await prisma.paymentDispute.deleteMany({ where: payments });
    await prisma.refund.deleteMany({ where: payments });
    await prisma.payment.deleteMany({ where: { collectedForOrganizerId: { in: organizerIds } } });
    await prisma.event.deleteMany({ where: ours });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function newOrganizer(label: string, extra: { ownedBySeedOwner?: boolean } = {}) {
  const owner = extra.ownedBySeedOwner ? await prisma.user.findUniqueOrThrow({ where: { email: "org1.owner@eventpass.test" } }) : null;
  const organizer = await prisma.organizer.create({
    data: {
      name: `Review ${label} ${ts}`,
      paymentCollectionMode: "PLATFORM_MANAGED",
      kycStatus: "verified",
      payoutAccount: { create: { accountHolderName: "Test Holder", accountNumberEncrypted: encryptSecret("123456789012"), accountNumberLast4: "9012", ifsc: "HDFC0001234", verifiedAt: new Date(), bankName: "HDFC" } },
      ...(owner ? { memberships: { create: { userId: owner.id, role: "owner", status: "active" } } } : {}),
    },
  });
  organizerIds.push(organizer.id);
  return organizer;
}

/** A paid ₹1,000 payment of which ₹900 is the organizer's, credited to the ledger. */
async function sale(organizerId: string) {
  const payment = await prisma.payment.create({
    data: { amount: 1000, baseAmount: 1000, organizerAmount: 900, platformFeeAmount: 100, platformRevenueAmount: 100, status: "paid", provider: "mock", pricingVersionId, collectedForOrganizerId: organizerId },
  });
  await postSaleCredit(prisma, payment.id);
  return payment;
}

async function refund(paymentId: string, amount: number) {
  const row = await prisma.refund.create({ data: { paymentId, amount, status: "PROCESSING", reason: "CUSTOMER_REQUEST", idempotencyKey: `review-${paymentId}-${Math.random()}`, provider: "mock" } });
  await finalizeRefundSuccess(row.id);
}

const dispute = (paymentId: string, id: string, status: string, amount = 1000) =>
  recordProviderDispute({ paymentId, provider: "mock", dispute: { providerDisputeId: `${id}-${ts}`, status, amount } });

const call = (token: string, path: string, init: RequestInit = {}) =>
  fetch(`${baseUrl}${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` } });

const config = { keyId: "k", keySecret: "s", accountNumber: "2323230000000000", webhookSecret: "w" };

/** A RazorpayX stand-in that follows the documented rules; `answers` overrides one path's next replies. */
function fakeRazorpay(answers: Partial<Record<"/contacts" | "/fund_accounts" | "/payouts", Array<{ status: number; body?: unknown } | "timeout">>> = {}) {
  const seen: Array<{ path: string; key?: string; body: Record<string, unknown> }> = [];
  let n = 0;
  const client = new RazorpayXClient(config, async (url, init) => {
    const path = url.replace("https://api.razorpay.com/v1", "") as "/contacts";
    seen.push({ path, key: init.headers["X-Payout-Idempotency"], body: JSON.parse(init.body ?? "{}") });
    const next = answers[path]?.shift();
    if (next === "timeout") throw new Error("socket hang up");
    const reply = next ?? { status: 200, body: { id: `${path.slice(1, 5)}_${ts}_${++n}_${Math.random().toString(36).slice(2, 8)}`, status: "processing" } };
    return { status: reply.status, ok: reply.status < 400, json: async () => reply.body ?? { error: { description: "refused" } } };
  });
  return { client, seen };
}

const event = (eventType: string, providerPayoutId: string, referenceId: string | null, extra: Record<string, unknown> = {}) => ({ eventType, providerPayoutId, referenceId, status: "", utr: null, failureReason: null, ...extra });

// ---------- RazorpayX ----------

test("the idempotency key is one Razorpay accepts: 4 to 36 letters, digits, hyphens, underscores or spaces", async () => {
  const organizer = await newOrganizer("key");
  await sale(organizer.id);
  const payout = await requestPayout({ organizerId: organizer.id, userId: null, amount: 900 });
  const { client, seen } = fakeRazorpay();
  await sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin", client });
  assert.match(seen.find((c) => c.path === "/payouts")!.key ?? "", /^[A-Za-z0-9_\- ]{4,36}$/);
});

test("a transfer above the IMPS limit goes by NEFT", async () => {
  const { client, seen } = fakeRazorpay();
  const base = { fundAccountId: "fa", referenceId: "r", narration: "ExhibitTix payout", idempotencyKey: "key-1" };
  await client.createPayout({ ...base, amountRupees: 500_000 });
  await client.createPayout({ ...base, amountRupees: 500_000.01 });
  assert.deepEqual(seen.map((c) => c.body.mode), ["IMPS", "NEFT"]);
});

test("after an unclear send, a refused retry never puts the request back on the pay-by-hand list", async () => {
  const organizer = await newOrganizer("double-pay");
  await sale(organizer.id);
  const payout = await requestPayout({ organizerId: organizer.id, userId: null, amount: 900 });
  // The first transfer reaches Razorpay but its answer is lost.
  const { client, seen } = fakeRazorpay({ "/payouts": ["timeout", { status: 429 }] });
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin", client }), { code: "RAIL_UNSURE" });
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin", client }), { code: "RAIL_UNSURE" });
  assert.equal((await prisma.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } })).status, "PROCESSING");

  // The next retry must be the same request, byte for byte: Razorpay refuses a reused key with a different body.
  await sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin", client });
  const transfers = seen.filter((c) => c.path === "/payouts");
  assert.equal(transfers.length, 3);
  assert.deepEqual(transfers[2], transfers[0]);
});

test("a contact refused on a retry does not reopen a transfer that may already have been sent", async () => {
  const organizer = await newOrganizer("contact-retry");
  await sale(organizer.id);
  const payout = await requestPayout({ organizerId: organizer.id, userId: null, amount: 900 });
  const { client } = fakeRazorpay({ "/payouts": ["timeout"] });
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin", client }), { code: "RAIL_UNSURE" });
  const { client: throttled } = fakeRazorpay({ "/contacts": [{ status: 429 }], "/payouts": ["timeout"] });
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin", client: throttled }), { code: "RAIL_UNSURE" });
  assert.equal((await prisma.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } })).status, "PROCESSING");
});

test("when nothing was sent yet, a failure before the transfer frees the request", async () => {
  const organizer = await newOrganizer("not-sent");
  await sale(organizer.id);
  const payout = await requestPayout({ organizerId: organizer.id, userId: null, amount: 900 });
  const { client } = fakeRazorpay({ "/contacts": ["timeout"] });
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin", client }), { code: "RAIL_REFUSED" });
  assert.equal((await prisma.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } })).status, "REQUESTED");
  assert.ok(new RazorpayXError("x", false) instanceof Error);
});

test("a bank confirmation for a request that went back to the list still marks it paid", async () => {
  const organizer = await newOrganizer("late-confirm");
  await sale(organizer.id);
  const payout = await requestPayout({ organizerId: organizer.id, userId: null, amount: 900 });
  const applied = await applyRazorpayXPayoutEvent(event("payout.processed", `pout_late_${ts}`, payout.id, { utr: "UTR-LATE" }));
  assert.equal(applied?.outcome, "paid");
  const row = await prisma.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } });
  assert.equal(row.status, "PAID");
  assert.equal(row.bankReference, "UTR-LATE");
});

test("a payout is not sent when a refund or dispute has since taken the money, or the organizer is no longer verified", async () => {
  const organizer = await newOrganizer("overdrawn");
  const payment = await sale(organizer.id);
  const payout = await requestPayout({ organizerId: organizer.id, userId: null, amount: 900 });
  await dispute(payment.id, "d-overdrawn", "created");
  const { client, seen } = fakeRazorpay();
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin", client }), { code: "INSUFFICIENT_BALANCE" });
  assert.equal(seen.length, 0);
  const queue = await (await call(adminToken, "/api/platform/payouts?status=REQUESTED")).json();
  assert.equal(queue.payouts.find((p: { id: string }) => p.id === payout.id).holdReason, "BALANCE_TAKEN");
  assert.ok(!(await (await call(adminToken, "/api/platform/payouts/export.csv")).text()).includes(payout.id), "not in the bank upload file");

  await dispute(payment.id, "d-overdrawn", "won");
  await prisma.organizer.update({ where: { id: organizer.id }, data: { kycStatus: "pending" } });
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin", client }), { code: "ORGANIZER_NOT_VERIFIED" });
  await prisma.organizer.update({ where: { id: organizer.id }, data: { kycStatus: "verified", suspended: true } });
  assert.ok(!(await (await call(adminToken, "/api/platform/payouts/export.csv")).text()).includes(payout.id), "a suspended organizer is not in the bank upload file");
  await prisma.organizer.update({ where: { id: organizer.id }, data: { suspended: false } });
  assert.ok((await (await call(adminToken, "/api/platform/payouts/export.csv")).text()).includes(payout.id));
});

// ---------- Paying by hand ----------

test("a request cannot be cancelled once the admin has taken the bank details to pay it", async () => {
  const organizer = await newOrganizer("cancel-race", { ownedBySeedOwner: true });
  await sale(organizer.id);
  const cancel = (id: string) => call(ownerToken, `/api/organizer/payouts/${organizer.id}/${id}/cancel`, { method: "POST" });

  const free = await requestPayout({ organizerId: organizer.id, userId: null, amount: 300 });
  assert.equal((await cancel(free.id)).status, 200);

  const viewed = await requestPayout({ organizerId: organizer.id, userId: null, amount: 300 });
  assert.equal((await call(adminToken, `/api/platform/payouts/${viewed.id}/details`)).status, 200);
  assert.equal((await cancel(viewed.id)).status, 409);

  const exported = await requestPayout({ organizerId: organizer.id, userId: null, amount: 300 });
  assert.ok((await (await call(adminToken, "/api/platform/payouts/export.csv")).text()).includes(exported.id));
  assert.equal((await cancel(exported.id)).status, 409);
  const mine = await (await call(ownerToken, "/api/organizer/payouts")).json();
  const row = mine.organizers.find((o: { organizer: { id: string } }) => o.organizer.id === organizer.id).payouts.find((p: { id: string }) => p.id === exported.id);
  assert.equal(row.beingPaid, true);

  // The admin can still record the transfer, or decline it.
  assert.equal((await call(adminToken, `/api/platform/payouts/${viewed.id}/mark-paid`, { method: "POST", body: JSON.stringify({ bankReference: "UTR-1" }) })).status, 200);
  assert.equal((await call(adminToken, `/api/platform/payouts/${exported.id}/reject`, { method: "POST", body: JSON.stringify({ reason: "Wrong branch" }) })).status, 200);
});

test("an admin can only confirm the bank account they were shown", async () => {
  const organizer = await newOrganizer("swap");
  await prisma.organizerPayoutAccount.update({ where: { organizerId: organizer.id }, data: { verifiedAt: null } });
  const listed = await (await call(adminToken, "/api/platform/payouts/bank-accounts")).json();
  const shown = listed.accounts.find((a: { organizerId: string }) => a.organizerId === organizer.id);
  const verify = (updatedAt: string) => call(adminToken, `/api/platform/payouts/bank-accounts/${organizer.id}/verify`, { method: "POST", body: JSON.stringify({ updatedAt }) });

  await new Promise((r) => setTimeout(r, 5));
  await prisma.organizerPayoutAccount.update({ where: { organizerId: organizer.id }, data: { accountHolderName: "Someone Else", accountNumberLast4: "6666", accountNumberEncrypted: encryptSecret("666666666666") } });
  assert.equal((await verify(shown.updatedAt)).status, 409);
  const row = await prisma.organizerPayoutAccount.findUniqueOrThrow({ where: { organizerId: organizer.id } });
  assert.equal(row.verifiedAt, null);
  assert.equal((await verify(row.updatedAt.toISOString())).status, 200);
});

// ---------- Balance ----------

test("an organizer who goes back to their own gateway can still be paid what they are owed", async () => {
  const organizer = await newOrganizer("switched-away");
  await sale(organizer.id);
  await prisma.organizer.update({ where: { id: organizer.id }, data: { paymentCollectionMode: "OWN_GATEWAY" } });
  assert.equal(Number((await requestPayout({ organizerId: organizer.id, userId: null, amount: 900 })).amount), 900);
});

test("money for an event that was moved to a later date is held until the new date", async () => {
  const organizer = await newOrganizer("postponed");
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: "org1.owner@eventpass.test" } });
  const row = await prisma.event.create({ data: { organizerId: organizer.id, ownerId: owner.id, eventType: "CONFERENCE", title: `Postponed ${ts}`, startDate: new Date(Date.now() - 10 * DAY), endDate: new Date(Date.now() - 9 * DAY) } });
  await sale(organizer.id);
  await prisma.organizerLedgerEntry.updateMany({ where: { organizerId: organizer.id }, data: { eventId: row.id } });
  assert.equal((await getOrganizerBalance(organizer.id)).available, 900);

  await prisma.event.update({ where: { id: row.id }, data: { startDate: new Date(Date.now() + 30 * DAY), endDate: new Date(Date.now() + 31 * DAY) } });
  const balance = await getOrganizerBalance(organizer.id);
  assert.equal(balance.available, 0);
  assert.equal(balance.pending, 900);
  assert.ok(balance.nextReleaseAt && balance.nextReleaseAt.getTime() > Date.now() + 30 * DAY);
  await assert.rejects(requestPayout({ organizerId: organizer.id, userId: null, amount: 900 }), { code: "INSUFFICIENT_BALANCE" });
  const balances = await (await call(adminToken, "/api/platform/payouts/balances")).json();
  const admin = balances.organizers.find((o: { organizerId: string }) => o.organizerId === organizer.id);
  assert.deepEqual([admin.available, admin.pending], [0, 900]);
});

test("a refund after a lost dispute does not take the organizer's share twice", async () => {
  const organizer = await newOrganizer("lost-then-refund");
  const payment = await sale(organizer.id);
  await dispute(payment.id, "d-ltr", "lost");
  assert.equal((await getOrganizerBalance(organizer.id)).available, 0);
  await refund(payment.id, 1000);
  assert.equal((await getOrganizerBalance(organizer.id)).available, 0);
});

test("an open dispute holds only what is still theirs, and nothing from sales that are not released yet", async () => {
  const refunded = await newOrganizer("hold-refunded");
  const first = await sale(refunded.id);
  await sale(refunded.id);
  await refund(first.id, 1000);
  await dispute(first.id, "d-hr", "created");
  assert.equal((await getOrganizerBalance(refunded.id)).available, 900, "the disputed sale was already refunded in full");

  const pending = await newOrganizer("hold-pending");
  const later = await sale(pending.id);
  await prisma.organizerLedgerEntry.updateMany({ where: { paymentId: later.id }, data: { availableAt: new Date(Date.now() + 5 * DAY) } });
  await sale(pending.id);
  await dispute(later.id, "d-hp", "created");
  assert.equal((await getOrganizerBalance(pending.id)).available, 900, "the disputed sale is not payable yet anyway");
});

test("two notices for the same dispute at the same moment both count", async () => {
  const organizer = await newOrganizer("dispute-race");
  const payment = await sale(organizer.id);
  await Promise.all([dispute(payment.id, "d-race", "created"), dispute(payment.id, "d-race", "lost")]);
  assert.equal((await prisma.paymentDispute.findFirstOrThrow({ where: { paymentId: payment.id } })).status, "LOST");
  assert.equal(await prisma.organizerLedgerEntry.count({ where: { organizerId: organizer.id, type: "ADJUSTMENT" } }), 1);
});
