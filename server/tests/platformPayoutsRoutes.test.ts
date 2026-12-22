import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { encryptSecret } from "../src/lib/paymentAccounts";
import { getOrganizerBalance, postSaleCredit, requestPayout } from "../src/lib/organizerLedger";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

/** Managed payments, platform admin side: the payout queue, paying and rejecting, balances, settings and exports. */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
let adminToken: string;
let organizerToken: string;
let pricingVersionId: string;
const organizerIds: string[] = [];
let original: { managedPaymentsEnabled: boolean; payoutHoldDays: number; minimumPayoutAmount: unknown } | null = null;

const call = (token: string, path: string, init: RequestInit = {}) =>
  fetch(`${baseUrl}/api/platform/payouts${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  adminToken = await login(baseUrl, "platform.admin@eventpass.test");
  organizerToken = await login(baseUrl, "org1.owner@eventpass.test");
  pricingVersionId = (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id;
  original = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { managedPaymentsEnabled: true, payoutHoldDays: true, minimumPayoutAmount: true } });
});

after(async () => {
  try {
    if (original) {
      await prisma.platformSettings.update({ where: { id: "singleton" }, data: { managedPaymentsEnabled: original.managedPaymentsEnabled, payoutHoldDays: original.payoutHoldDays, minimumPayoutAmount: Number(original.minimumPayoutAmount) } });
    } else {
      await prisma.platformSettings.deleteMany({ where: { id: "singleton" } });
    }
    await prisma.organizerLedgerEntry.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.organizerPayout.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await prisma.payment.deleteMany({ where: { collectedForOrganizerId: { in: organizerIds } } });
    await prisma.organizer.deleteMany({ where: { id: { in: organizerIds } } });
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function organizerWithOpenPayout(label: string, holder = "Ravi Kumar") {
  const organizer = await prisma.organizer.create({
    data: {
      name: `=Payout ${label} ${ts}`, // a leading "=" must be neutralised in the CSV
      paymentCollectionMode: "PLATFORM_MANAGED",
      kycStatus: "verified",
      payoutAccount: { create: { accountHolderName: holder, accountNumberEncrypted: encryptSecret("987654321098"), accountNumberLast4: "1098", ifsc: "ICIC0000001", verifiedAt: new Date(), bankName: "ICICI" } },
    },
  });
  organizerIds.push(organizer.id);
  const payment = await prisma.payment.create({
    data: { amount: 1000, baseAmount: 1000, organizerAmount: 900, platformFeeAmount: 100, platformRevenueAmount: 100, status: "paid", provider: "mock", pricingVersionId, collectedForOrganizerId: organizer.id },
  });
  await postSaleCredit(prisma, payment.id);
  const payout = await requestPayout({ organizerId: organizer.id, userId: null, amount: 600 });
  return { organizer, payout };
}

test("platform payouts: only a platform admin, and the full bank number only where it is audited", async () => {
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 }, create: { id: "singleton", managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 } });
  const { organizer, payout } = await organizerWithOpenPayout("queue");

  for (const path of ["", "/balances", "/export.csv", `/${payout.id}/details`]) {
    assert.equal((await call(organizerToken, path)).status, 403, `organizer must not reach ${path || "/"}`);
  }
  assert.equal((await call(organizerToken, `/${payout.id}/send-razorpay`, { method: "POST" })).status, 403);
  assert.equal((await call(organizerToken, `/${payout.id}/check-razorpay`, { method: "POST" })).status, 403);
  // Checking a payout needs RazorpayX too; without it the admin is told so and nothing changes.
  assert.equal((await call(adminToken, `/${payout.id}/check-razorpay`, { method: "POST" })).status, 409);
  // RazorpayX is not configured in tests, so sending is refused and the request stays waiting.
  assert.equal((await call(adminToken, `/${payout.id}/send-razorpay`, { method: "POST" })).status, 409);
  assert.equal((await prisma.organizerPayout.findUniqueOrThrow({ where: { id: payout.id } })).status, "REQUESTED");
  assert.equal((await call(organizerToken, `/${payout.id}/mark-paid`, { method: "POST", body: JSON.stringify({ bankReference: "UTR9999" }) })).status, 403);
  assert.equal((await call(organizerToken, "/settings", { method: "PUT", body: JSON.stringify({ managedPaymentsEnabled: false }) })).status, 403);

  // The queue shows masked details only.
  const queueText = await (await call(adminToken, "?status=REQUESTED")).text();
  assert.ok(queueText.includes("XXXXXX1098") && !queueText.includes("987654321098"));
  assert.ok((JSON.parse(queueText).payouts as Array<{ id: string }>).some((p) => p.id === payout.id));

  // Details and export give the full number and write an audit entry each.
  const details = await (await call(adminToken, `/${payout.id}/details`)).json();
  assert.equal(details.destination.accountNumber, "987654321098");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "payout.bank_details_viewed", entityId: payout.id } }));
  const csv = await (await call(adminToken, "/export.csv")).text();
  assert.ok(csv.includes("987654321098") && csv.includes(`'=Payout queue ${ts}`), "full number is exported and a leading = is neutralised");
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "payout.export_downloaded" } }));

  // The organizer never gets it back, through their own screens.
  const own = await fetch(`${baseUrl}/api/organizer/payouts`, { headers: { Authorization: `Bearer ${organizerToken}` } }).then((r) => r.text());
  assert.ok(!own.includes("987654321098") && !own.includes("accountNumberEncrypted"));
  void organizer;
});

test("platform payouts: mark paid needs a reference, once; reject needs a reason and returns the money", async () => {
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 }, create: { id: "singleton", managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 } });
  const paid = await organizerWithOpenPayout("paid");
  assert.equal((await call(adminToken, `/${paid.payout.id}/mark-paid`, { method: "POST", body: JSON.stringify({ bankReference: "" }) })).status, 400);
  const ok = await call(adminToken, `/${paid.payout.id}/mark-paid`, { method: "POST", body: JSON.stringify({ bankReference: "UTR123456" }) });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).payout.status, "PAID");
  assert.equal((await call(adminToken, `/${paid.payout.id}/mark-paid`, { method: "POST", body: JSON.stringify({ bankReference: "UTR123456" }) })).status, 409);
  assert.equal((await call(adminToken, `/${paid.payout.id}/reject`, { method: "POST", body: JSON.stringify({ reason: "too late" }) })).status, 409);
  assert.equal((await getOrganizerBalance(paid.organizer.id)).paidOut, 600);
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "payout.paid", entityId: paid.payout.id } }));
  const paidNotice = await prisma.$queryRaw<Array<{ event_type: string }>>`SELECT event_type FROM notification_intents WHERE idempotency_key = ${`payout:${paid.payout.id}:PAYOUT_PAID`}`;
  assert.equal(paidNotice[0]?.event_type, "PAYOUT_PAID");

  const rejected = await organizerWithOpenPayout("rejected");
  assert.equal((await call(adminToken, `/${rejected.payout.id}/reject`, { method: "POST", body: JSON.stringify({ reason: "" }) })).status, 400);
  const res = await call(adminToken, `/${rejected.payout.id}/reject`, { method: "POST", body: JSON.stringify({ reason: "Bank details do not match" }) });
  assert.equal(res.status, 200);
  assert.equal((await getOrganizerBalance(rejected.organizer.id)).available, 900);
  const declinedNotice = await prisma.$queryRaw<Array<{ payload: { reason?: string } }>>`SELECT payload FROM notification_intents WHERE idempotency_key = ${`payout:${rejected.payout.id}:PAYOUT_DECLINED`}`;
  assert.equal(declinedNotice[0]?.payload.reason, "Bank details do not match");
  assert.equal((await call(adminToken, "/missing-payout/mark-paid", { method: "POST", body: JSON.stringify({ bankReference: "UTR123456" }) })).status, 404);
});

test("platform payouts: balances add up and settings are validated and audited", async () => {
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: { managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 }, create: { id: "singleton", managedPaymentsEnabled: true, payoutHoldDays: 0, minimumPayoutAmount: 500 } });
  const { organizer } = await organizerWithOpenPayout("balance");
  const balances = await (await call(adminToken, "/balances")).json();
  const row = (balances.organizers as Array<{ organizerId: string; available: number; requested: number }>).find((o) => o.organizerId === organizer.id);
  assert.ok(row);
  assert.equal(row.available, 300);
  assert.equal(row.requested, 600);
  assert.ok(balances.totals.available >= 300);

  assert.equal((await call(adminToken, "/settings", { method: "PUT", body: JSON.stringify({ payoutHoldDays: -1 }) })).status, 400);
  assert.equal((await call(adminToken, "/settings", { method: "PUT", body: JSON.stringify({ unknown: 1 }) })).status, 400);
  const saved = await call(adminToken, "/settings", { method: "PUT", body: JSON.stringify({ payoutHoldDays: 7, minimumPayoutAmount: 1000 }) });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).settings, { managedPaymentsEnabled: true, payoutHoldDays: 7, minimumPayoutAmount: 1000 });
  assert.ok(await prisma.auditLog.findFirst({ where: { action: "payout.settings_changed" } }));
});

test("platform payouts: unchecked bank accounts are listed masked and only an admin can verify them, with an audit entry", async () => {
  const { organizer } = await (async () => {
    const created = await prisma.organizer.create({
      data: { name: `Verify ${ts}`, paymentCollectionMode: "PLATFORM_MANAGED", payoutAccount: { create: { accountHolderName: "Asha Verma", accountNumberEncrypted: encryptSecret("111122223333"), accountNumberLast4: "3333", ifsc: "SBIN0000001", bankName: "SBI" } } },
    });
    organizerIds.push(created.id);
    return { organizer: created };
  })();
  assert.equal((await call(organizerToken, `/bank-accounts`)).status, 403);
  const listed = await call(adminToken, `/bank-accounts`);
  assert.equal(listed.status, 200);
  const text = await listed.text();
  assert.ok(text.includes("Asha Verma") && text.includes("XXXXXX3333") && !text.includes("111122223333"));

  assert.equal((await call(organizerToken, `/bank-accounts/${organizer.id}/verify`, { method: "POST" })).status, 403);
  const shown = (JSON.parse(text).accounts as Array<{ organizerId: string; updatedAt: string }>).find((a) => a.organizerId === organizer.id)!;
  assert.equal((await call(adminToken, `/bank-accounts/${organizer.id}/verify`, { method: "POST" })).status, 400, "the admin must say which version they checked");
  const verified = await call(adminToken, `/bank-accounts/${organizer.id}/verify`, { method: "POST", body: JSON.stringify({ updatedAt: shown.updatedAt }) });
  assert.equal(verified.status, 200);
  const row = await prisma.organizerPayoutAccount.findUniqueOrThrow({ where: { organizerId: organizer.id } });
  assert.ok(row.verifiedAt && row.verifiedByUserId);
  assert.ok(!(await (await call(adminToken, `/bank-accounts`)).text()).includes("Asha Verma"));
  assert.ok((await prisma.auditLog.count({ where: { action: "payout.bank_account_verified", entityId: row.id } })) >= 1);
  assert.equal((await call(adminToken, `/bank-accounts/00000000-0000-0000-0000-000000000000/verify`, { method: "POST", body: JSON.stringify({ updatedAt: shown.updatedAt }) })).status, 404);
});
