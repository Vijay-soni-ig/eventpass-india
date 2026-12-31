import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { decryptSecret } from "../src/lib/paymentAccounts";
import { postSaleCredit } from "../src/lib/organizerLedger";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * Managed payments, organizer side: who may see and change what, that the bank account number is stored encrypted
 * and never returned in full, and the request / cancel payout flow. The ledger rules themselves are covered in
 * managedPaymentsLedger.test.ts.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
let original: { managedPaymentsEnabled: boolean; payoutHoldDays: number; minimumPayoutAmount: unknown } | null = null;
let pricingVersionId: string;

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });
const api = (token: string, path: string, init: RequestInit = {}) => fetch(`${baseUrl}/api/organizer/payouts${path}`, { ...init, headers: { ...auth(token), ...(init.headers ?? {}) } });
const BANK = { accountHolderName: "Asha Rao", accountNumber: "123456789012", ifsc: "hdfc0001234", bankName: "HDFC Bank" };

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  original = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select: { managedPaymentsEnabled: true, payoutHoldDays: true, minimumPayoutAmount: true } });
  pricingVersionId = (await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } })).id;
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
    await cleanupOrganizers(organizerIds);
  } finally {
    await stop();
    await prisma.$disconnect();
  }
});

async function setSettings(data: { managedPaymentsEnabled?: boolean; payoutHoldDays?: number; minimumPayoutAmount?: number }) {
  await prisma.platformSettings.upsert({ where: { id: "singleton" }, update: data, create: { id: "singleton", ...data } });
}

test("managed payouts: access, bank account safety, request and cancel", async () => {
  await setSettings({ managedPaymentsEnabled: false, payoutHoldDays: 0, minimumPayoutAmount: 500 });
  const a = await bootstrapOrganizer(baseUrl, "payout-a", ts);
  const b = await bootstrapOrganizer(baseUrl, "payout-b", ts);
  organizerIds.push(a.organizerId, b.organizerId);

  // A signed-in visitor with no organizer cannot look.
  const visitor = await fetch(`${baseUrl}/api/auth/signup`, { method: "POST", headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `payout-visitor:${ts}` }, body: JSON.stringify({ email: `payout-visitor-${ts}@example.com`, password: "TestPassword123!", fullName: "Visitor", userType: "visitor" }) }).then((r) => r.json());
  assert.equal((await api(visitor.token, "")).status, 403);

  // Off: the organizer sees that payouts are not available and cannot switch to them.
  const view = await (await api(a.token, "")).json();
  assert.equal(view.managedPaymentsEnabled, false);
  assert.equal(view.organizers[0].mode, "PLATFORM_MANAGED");
  assert.equal(view.organizers[0].canManage, true);
  const refused = await api(a.token, `/${a.organizerId}/mode`, { method: "PUT", body: JSON.stringify({ mode: "PLATFORM_MANAGED" }) });
  assert.equal(refused.status, 409);

  await setSettings({ managedPaymentsEnabled: true });
  assert.equal((await api(a.token, `/${a.organizerId}/mode`, { method: "PUT", body: JSON.stringify({ mode: "PLATFORM_MANAGED" }) })).status, 200);
  // Another organizer's owner cannot change this organizer's settings.
  assert.equal((await api(b.token, `/${a.organizerId}/mode`, { method: "PUT", body: JSON.stringify({ mode: "OWN_GATEWAY" }) })).status, 403);
  assert.equal((await api(b.token, `/${a.organizerId}/bank-account`, { method: "PUT", body: JSON.stringify(BANK) })).status, 403);
  assert.equal((await prisma.organizer.findUniqueOrThrow({ where: { id: a.organizerId } })).paymentCollectionMode, "PLATFORM_MANAGED");

  // Bank account: validated, encrypted, and never returned in full.
  assert.equal((await api(a.token, `/${a.organizerId}/bank-account`, { method: "PUT", body: JSON.stringify({ ...BANK, ifsc: "BAD" }) })).status, 400);
  assert.equal((await api(a.token, `/${a.organizerId}/bank-account`, { method: "PUT", body: JSON.stringify({ ...BANK, accountNumber: "12ab" }) })).status, 400);
  const saved = await api(a.token, `/${a.organizerId}/bank-account`, { method: "PUT", body: JSON.stringify(BANK) });
  assert.equal(saved.status, 201);
  const savedText = await saved.text();
  assert.ok(!savedText.includes("123456789012"), "the full account number must not be returned");
  assert.ok(savedText.includes("XXXXXX9012"));
  const row = await prisma.organizerPayoutAccount.findUniqueOrThrow({ where: { organizerId: a.organizerId } });
  assert.notEqual(row.accountNumberEncrypted, "123456789012");
  assert.equal(decryptSecret(row.accountNumberEncrypted), "123456789012");
  assert.equal(row.ifsc, "HDFC0001234");
  const audits = await prisma.auditLog.findMany({ where: { action: "payout.bank_account_saved", entityId: row.id } });
  assert.ok(audits.length >= 1 && audits.every((entry) => !JSON.stringify(entry.metadata).includes("123456789012")));
  const listed = await (await api(a.token, "")).text();
  assert.ok(!listed.includes("123456789012") && listed.includes("XXXXXX9012"));

  // Weekly payouts: owner only, and only with a bank account.
  const auto = (token: string, enabled: boolean) => api(token, `/${a.organizerId}/auto-payout`, { method: "PUT", body: JSON.stringify({ enabled }) });
  assert.equal((await auto(b.token, true)).status, 403);
  assert.equal((await auto(a.token, true)).status, 200);
  assert.equal((await (await api(a.token, "")).json()).organizers[0].autoPayoutEnabled, true);
  assert.equal((await auto(a.token, false)).status, 200);
  assert.equal((await prisma.organizer.findUniqueOrThrow({ where: { id: a.organizerId } })).autoPayoutEnabled, false);

  // Not verified yet: the organizer's KYC first, then the bank account, and any change to the account starts the check again.
  const requestFor = () => api(a.token, `/${a.organizerId}/request`, { method: "POST", body: JSON.stringify({ amount: 600 }) });
  const unverified = await requestFor();
  assert.equal(unverified.status, 409);
  assert.equal((await unverified.json()).code, "ORGANIZER_NOT_VERIFIED");
  await prisma.organizer.update({ where: { id: a.organizerId }, data: { kycStatus: "verified" } });
  assert.equal((await (await requestFor()).json()).code, "BANK_NOT_VERIFIED");
  assert.equal((await (await api(a.token, "")).json()).organizers[0].bankAccount.verified, false);
  await prisma.organizerPayoutAccount.update({ where: { organizerId: a.organizerId }, data: { verifiedAt: new Date() } });
  assert.equal((await (await api(a.token, "")).json()).organizers[0].bankAccount.verified, true);
  assert.equal((await api(a.token, `/${a.organizerId}/bank-account`, { method: "PUT", body: JSON.stringify({ ...BANK, accountNumber: "123456789099" }) })).status, 200);
  assert.equal((await (await requestFor()).json()).code, "BANK_NOT_VERIFIED", "a changed account has to be checked again");
  assert.equal((await api(a.token, `/${a.organizerId}/bank-account`, { method: "PUT", body: JSON.stringify(BANK) })).status, 200);
  await prisma.organizerPayoutAccount.update({ where: { organizerId: a.organizerId }, data: { verifiedAt: new Date() } });

  // Nothing earned yet.
  assert.equal((await api(a.token, `/${a.organizerId}/request`, { method: "POST", body: JSON.stringify({ amount: 600 }) })).status, 400);

  // Earn ₹900, then request, see it, cancel it.
  const payment = await prisma.payment.create({
    data: { amount: 1000, baseAmount: 1000, organizerAmount: 900, platformFeeAmount: 100, platformRevenueAmount: 100, status: "paid", provider: "mock", pricingVersionId, collectedForOrganizerId: a.organizerId },
  });
  await postSaleCredit(prisma, payment.id);
  const requested = await api(a.token, `/${a.organizerId}/request`, { method: "POST", body: JSON.stringify({ amount: 600 }) });
  assert.equal(requested.status, 201);
  const payout = (await requested.json()).payout as { id: string };
  assert.equal((await api(b.token, `/${a.organizerId}/${payout.id}/cancel`, { method: "POST" })).status, 403);
  let state = (await (await api(a.token, "")).json()).organizers[0];
  assert.equal(state.balance.available, 300);
  assert.equal(state.balance.requested, 600);
  assert.equal(state.payouts[0].status, "REQUESTED");
  assert.equal(state.payouts[0].destination.accountNumberMasked, "XXXXXX9012");

  assert.equal((await api(a.token, `/${a.organizerId}/${payout.id}/cancel`, { method: "POST" })).status, 200);
  assert.equal((await api(a.token, `/${a.organizerId}/${payout.id}/cancel`, { method: "POST" })).status, 409);
  state = (await (await api(a.token, "")).json()).organizers[0];
  assert.equal(state.balance.available, 900);

  // Statement CSV: own organizer only.
  const csv = await api(a.token, `/${a.organizerId}/statement.csv`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
  const text = await csv.text();
  assert.ok(text.startsWith('"Date (IST)","Type"') && text.includes('"SALE"') && text.includes('"PAYOUT_REVERSAL"'));
  assert.equal((await api(b.token, `/${a.organizerId}/statement.csv`)).status, 403);
});
