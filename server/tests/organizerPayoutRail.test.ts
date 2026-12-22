import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { prisma } from "../src/lib/prisma";
import { getOrganizerBalance, postSaleCredit, requestPayout, markPayoutPaid } from "../src/lib/organizerLedger";
import { applyRazorpayXPayoutEvent, checkPayoutWithRazorpayX, sendPayoutViaRazorpayX } from "../src/lib/organizerPayoutRail";
import { RazorpayXClient, RazorpayXError, parseRazorpayXPayoutEvent, verifyRazorpayXWebhook } from "../src/lib/payments/razorpayX";
import { encryptSecret } from "../src/lib/paymentAccounts";

const ts = Date.now();
const organizerIds: string[] = [];
let originalSettings: { managedPaymentsEnabled: boolean; payoutHoldDays: number; minimumPayoutAmount: unknown } | null = null;
let pricingVersionId: string;

before(async () => {
  originalSettings = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { managedPaymentsEnabled: true, payoutHoldDays: true, minimumPayoutAmount: true } });
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 }, create: { id: "singleton", managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 } });
  pricingVersionId = (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id;
});

after(async () => {
  try {
    if (originalSettings) {
      await prisma.platformSettings.update({ where: { id: "singleton" }, data: { managedPaymentsEnabled: originalSettings.managedPaymentsEnabled, payoutHoldDays: originalSettings.payoutHoldDays, minimumPayoutAmount: Number(originalSettings.minimumPayoutAmount) } });
    } else {
      await prisma.platformSettings.deleteMany({ where: { id: "singleton" } });
    }
    await prisma.organizerLedgerEntry.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.organizerPayout.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.payment.deleteMany({ where: { collectedForOrganizerId: { in: organizerIds } } });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
  } finally {
    await prisma.$disconnect();
  }
});

/** An organizer with ₹900 available and a requested payout of ₹900. */
async function organizerWithRequest(label: string) {
  const organizer = await prisma.organizer.create({
    data: {
      name: `Rail ${label} ${ts}`,
      paymentCollectionMode: "PLATFORM_MANAGED",
      kycStatus: "verified",
      payoutAccount: { create: { accountHolderName: "Test Holder", accountNumberEncrypted: encryptSecret("123456789012"), accountNumberLast4: "9012", ifsc: "HDFC0001234", verifiedAt: new Date(), bankName: "HDFC" } },
    },
  });
  organizerIds.push(organizer.id);
  const payment = await prisma.payment.create({
    data: { amount: 1000, baseAmount: 1000, organizerAmount: 900, platformFeeAmount: 100, platformRevenueAmount: 100, status: "paid", provider: "mock", pricingVersionId, collectedForOrganizerId: organizer.id },
  });
  await postSaleCredit(prisma, payment.id);
  const payout = await requestPayout({ organizerId: organizer.id, userId: null, amount: 900 });
  return { organizer, payout };
}

function fakeClient(overrides: Partial<Record<"createContact" | "createFundAccount" | "createPayout", () => Promise<unknown>>> = {}) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    createContact: async (args: Record<string, unknown>) => { calls.push({ name: "contact", args }); return overrides.createContact ? overrides.createContact() : "cont_1"; },
    createFundAccount: async (args: Record<string, unknown>) => { calls.push({ name: "fund", args }); return overrides.createFundAccount ? overrides.createFundAccount() : "fa_1"; },
    createPayout: async (args: Record<string, unknown>) => { calls.push({ name: "payout", args }); return overrides.createPayout ? overrides.createPayout() : { providerPayoutId: `pout_${ts}_${Math.random().toString(36).slice(2, 8)}`, status: "queued" }; },
  } as unknown as RazorpayXClient;
  return { client, calls };
}

const event = (eventType: string, providerPayoutId: string, extra: Record<string, unknown> = {}) => ({ eventType, providerPayoutId, referenceId: null, status: "", utr: null, failureReason: null, ...extra });

test("sending a payout moves it to processing, pays the saved account, and the bank's answer finishes it", async () => {
  const { organizer, payout } = await organizerWithRequest("send");
  const { client, calls } = fakeClient();
  const sent = await sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin-1", client });
  assert.equal(sent.status, "PROCESSING");
  assert.equal(sent.rail, "RAZORPAYX");
  assert.ok(sent.providerPayoutId);
  const fund = calls.find((c) => c.name === "fund")!;
  assert.equal(fund.args.accountNumber, "123456789012");
  assert.equal(calls.find((c) => c.name === "payout")!.args.amountRupees, 900);
  assert.equal(calls.find((c) => c.name === "payout")!.args.idempotencyKey, payout.id);

  // While it is on its way the money stays held, and nobody can pay or send it a second time.
  const held = await getOrganizerBalance(organizer.id);
  assert.equal(held.available, 0);
  assert.equal(held.requested, 900);
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin-2", client }), { code: "PAYOUT_NOT_OPEN" });
  await assert.rejects(markPayoutPaid({ payoutId: payout.id, adminUserId: "admin-2", bankReference: "X" }), { code: "PAYOUT_NOT_OPEN" });

  const paid = await applyRazorpayXPayoutEvent(event("payout.processed", sent.providerPayoutId!, { utr: "UTR-BANK-1" }));
  assert.equal(paid?.outcome, "paid");
  const row = await prisma.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } });
  assert.equal(row.status, "PAID");
  assert.equal(row.bankReference, "UTR-BANK-1");
  assert.equal((await getOrganizerBalance(organizer.id)).paidOut, 900);
  // The same notice twice changes nothing.
  assert.equal((await applyRazorpayXPayoutEvent(event("payout.processed", sent.providerPayoutId!, { utr: "OTHER" })))?.outcome, "ignored");
  assert.equal((await prisma.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } })).bankReference, "UTR-BANK-1");
});

test("a failed or reversed transfer gives the money back once", async () => {
  const { organizer, payout } = await organizerWithRequest("fail");
  const { client } = fakeClient();
  const sent = await sendPayoutViaRazorpayX({ payoutId: payout.id, adminUserId: "admin-1", client });
  const failed = await applyRazorpayXPayoutEvent(event("payout.failed", sent.providerPayoutId!, { failureReason: "Beneficiary account closed" }));
  assert.equal(failed?.outcome, "returned");
  const row = await prisma.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } });
  assert.equal(row.status, "REJECTED");
  assert.match(row.rejectionReason ?? "", /Beneficiary account closed/);
  assert.equal((await getOrganizerBalance(organizer.id)).available, 900);
  assert.equal((await applyRazorpayXPayoutEvent(event("payout.reversed", sent.providerPayoutId!)))?.outcome, "ignored");
  assert.equal((await getOrganizerBalance(organizer.id)).available, 900);

  // A bank reversal after "paid" also returns the money.
  const second = await organizerWithRequest("reversed");
  const sentB = await sendPayoutViaRazorpayX({ payoutId: second.payout.id, adminUserId: "admin-1", client });
  await applyRazorpayXPayoutEvent(event("payout.processed", sentB.providerPayoutId!, { utr: "U2" }));
  assert.equal((await applyRazorpayXPayoutEvent(event("payout.reversed", sentB.providerPayoutId!)))?.outcome, "returned");
  assert.equal((await getOrganizerBalance(second.organizer.id)).available, 900);
});

test("a refusal puts the request back on the waiting list; an unclear failure can be retried without paying twice", async () => {
  const refused = await organizerWithRequest("refused");
  const refusingClient = fakeClient({ createFundAccount: async () => { throw new RazorpayXError("Invalid IFSC", true, 400); } }).client;
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: refused.payout.id, adminUserId: "admin-1", client: refusingClient }), { code: "RAIL_REFUSED" });
  const back = await prisma.organizerPayout.findUniqueOrThrow({ where: { id: refused.payout.id } });
  assert.equal(back.status, "REQUESTED");
  assert.equal(back.rail, "MANUAL");

  const unsure = await organizerWithRequest("unsure");
  const flaky = fakeClient({ createPayout: async () => { throw new RazorpayXError("Could not reach Razorpay.", false); } }).client;
  await assert.rejects(sendPayoutViaRazorpayX({ payoutId: unsure.payout.id, adminUserId: "admin-1", client: flaky }), { code: "RAIL_UNSURE" });
  const stuck = await prisma.organizerPayout.findUniqueOrThrow({ where: { id: unsure.payout.id } });
  assert.equal(stuck.status, "PROCESSING");
  assert.equal(stuck.providerPayoutId, null);
  const retry = await sendPayoutViaRazorpayX({ payoutId: unsure.payout.id, adminUserId: "admin-1", client: fakeClient().client });
  assert.ok(retry.providerPayoutId);
});

test("webhooks need a valid signature and only payout events are read", () => {
  const body = Buffer.from(JSON.stringify({ event: "payout.processed", payload: { payout: { entity: { id: "pout_1", status: "processed", utr: "U1", reference_id: "abc" } } } }));
  const sign = (secret: string) => crypto.createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifyRazorpayXWebhook(body, sign("s3cret"), "s3cret"), true);
  assert.equal(verifyRazorpayXWebhook(body, sign("other"), "s3cret"), false);
  assert.equal(verifyRazorpayXWebhook(body, undefined, "s3cret"), false);
  assert.equal(verifyRazorpayXWebhook(body, "nothex", "s3cret"), false);
  assert.deepEqual(parseRazorpayXPayoutEvent(body), { eventType: "payout.processed", providerPayoutId: "pout_1", referenceId: "abc", status: "processed", utr: "U1", failureReason: null });
  assert.equal(parseRazorpayXPayoutEvent(Buffer.from(JSON.stringify({ event: "payment.captured", payload: {} }))), null);
});

test("the client sends rupees as paise with an idempotency key and treats 4xx as a definite refusal", async () => {
  const seen: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
  const respond = (status: number, json: unknown) => async (url: string, init: { headers: Record<string, string>; body?: string }) => {
    seen.push({ url, headers: init.headers, body: JSON.parse(init.body ?? "{}") });
    return { status, ok: status < 400, json: async () => json };
  };
  const config = { keyId: "k", keySecret: "s", accountNumber: "2323230000000000", webhookSecret: "w" };
  const ok = new RazorpayXClient(config, respond(200, { id: "pout_9", status: "queued" }));
  const result = await ok.createPayout({ fundAccountId: "fa_1", amountRupees: 900.5, referenceId: "ref", narration: "ExhibitTix payout", idempotencyKey: "key-1" });
  assert.equal(result.providerPayoutId, "pout_9");
  assert.equal(seen[0].body.amount, 90050);
  assert.equal(seen[0].body.account_number, "2323230000000000");
  assert.equal(seen[0].headers["X-Payout-Idempotency"], "key-1");
  assert.match(seen[0].headers.Authorization, /^Basic /);
  const bad = new RazorpayXClient(config, respond(400, { error: { description: "Insufficient balance" } }));
  await assert.rejects(bad.createContact({ name: "A", referenceId: "r" }), (e: unknown) => e instanceof RazorpayXError && e.definitive && /Insufficient balance/.test(e.message));
  const down = new RazorpayXClient(config, respond(502, {}));
  await assert.rejects(down.createContact({ name: "A", referenceId: "r" }), (e: unknown) => e instanceof RazorpayXError && !e.definitive);
});

function statusClient(answer: () => Promise<unknown>) {
  return { fetchPayout: async () => answer() } as unknown as RazorpayXClient;
}

test("a payout whose webhook never came can be checked with Razorpay: processed pays it, failed returns the money, queued waits", async () => {
  // Processed: marked paid with the bank reference, once.
  const paid = await organizerWithRequest("check-paid");
  const sentPaid = await sendPayoutViaRazorpayX({ payoutId: paid.payout.id, adminUserId: "admin-1", client: fakeClient().client });
  const waiting = await checkPayoutWithRazorpayX({ payoutId: paid.payout.id, client: statusClient(async () => event("payout.queued", sentPaid.providerPayoutId!, { status: "queued" })) });
  assert.equal(waiting.outcome, "still_waiting");
  assert.equal((await prisma.organizerPayout.findUniqueOrThrow({ where: { id: paid.payout.id } })).status, "PROCESSING");
  const done = await checkPayoutWithRazorpayX({ payoutId: paid.payout.id, client: statusClient(async () => event("payout.processed", sentPaid.providerPayoutId!, { status: "processed", utr: "UTR-CHECK-1" })) });
  assert.equal(done.outcome, "paid");
  assert.equal((await prisma.organizerPayout.findUniqueOrThrow({ where: { id: paid.payout.id } })).bankReference, "UTR-CHECK-1");
  // Checking again after it is closed is refused, not applied twice.
  await assert.rejects(checkPayoutWithRazorpayX({ payoutId: paid.payout.id, client: statusClient(async () => event("payout.processed", sentPaid.providerPayoutId!)) }), { code: "PAYOUT_NOT_OPEN" });

  // Failed: the money goes back to the organizer's balance once.
  const failed = await organizerWithRequest("check-failed");
  const sentFailed = await sendPayoutViaRazorpayX({ payoutId: failed.payout.id, adminUserId: "admin-1", client: fakeClient().client });
  const returned = await checkPayoutWithRazorpayX({ payoutId: failed.payout.id, client: statusClient(async () => event("payout.failed", sentFailed.providerPayoutId!, { status: "failed", failureReason: "Account closed" })) });
  assert.equal(returned.outcome, "returned");
  assert.equal((await getOrganizerBalance(failed.organizer.id)).available, 900);

  // Razorpay unreachable: nothing changes and the admin is told.
  const down = await organizerWithRequest("check-down");
  await sendPayoutViaRazorpayX({ payoutId: down.payout.id, adminUserId: "admin-1", client: fakeClient().client });
  await assert.rejects(checkPayoutWithRazorpayX({ payoutId: down.payout.id, client: statusClient(async () => { throw new RazorpayXError("Could not reach Razorpay.", false); }) }), { code: "RAIL_UNSURE" });
  assert.equal((await prisma.organizerPayout.findUniqueOrThrow({ where: { id: down.payout.id } })).status, "PROCESSING");

  // A payout that was never sent to Razorpay cannot be checked.
  const never = await organizerWithRequest("check-never");
  await assert.rejects(checkPayoutWithRazorpayX({ payoutId: never.payout.id, client: statusClient(async () => event("payout.processed", "x")) }), { code: "PAYOUT_NOT_OPEN" });
});

test("the Razorpay client reads a payout's status without sending money", async () => {
  const seen: Array<{ url: string; method: string }> = [];
  const client = new RazorpayXClient(
    { keyId: "k", keySecret: "s", accountNumber: "a", webhookSecret: "w" },
    async (url, init) => { seen.push({ url, method: init.method }); return { status: 200, ok: true, json: async () => ({ id: "pout_9", status: "processed", utr: "UTR9", reference_id: "ref1" }) }; },
  );
  const result = await client.fetchPayout("pout_9");
  assert.deepEqual(seen, [{ url: "https://api.razorpay.com/v1/payouts/pout_9", method: "GET" }]);
  assert.equal(result.eventType, "payout.processed");
  assert.equal(result.utr, "UTR9");
});
