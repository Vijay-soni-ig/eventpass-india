import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import crypto from "crypto";
import { prisma } from "../src/lib/prisma";
import { decryptSecret, encryptSecret, modeFromKeyId, PaymentAccountError, resolveCheckoutAccount } from "../src/lib/paymentAccounts";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

/**
 * Organizers connect their own Razorpay account, so ticket and stall money
 * goes straight to them. In tests the platform runs the mock gateway, which
 * simulates a connected account signed with that account's own webhook
 * secret. Covers: secrets are write-only and encrypted, only the owner can
 * connect, payments are opened on the organizer's account, and a webhook can
 * only move payments that belong to the account it was signed for.
 */

const ts = Date.now();
let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const eventIds: string[] = [];
const userIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  try {
    const orders = await prisma.eventTicketOrder.findMany({ where: { eventId: { in: eventIds } }, select: { paymentId: true } });
    const paymentIds = orders.map((order) => order.paymentId);
    await prisma.eventTicket.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketOrder.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.paymentEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
    await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    await prisma.eventTicketReservation.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventRegistration.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.eventTicketType.deleteMany({ where: { eventId: { in: eventIds } } });
    await prisma.organizerPaymentAccount.deleteMany({ where: { organizerId: { in: organizerIds } } });
    await cleanupOrganizers(organizerIds);
    await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  } catch (error) {
    console.error("organizerPaymentAccount cleanup failed", error);
  } finally {
    await stop();
  }
});

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });
const KEY_SECRET = "s3cretKeyValue1234";
const PLATFORM_MOCK_SECRET = process.env.MOCK_PAYMENT_SECRET || "mock-payment-secret-dev-only";

async function signup(label: string) {
  const email = `payacct-${label}-${ts}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `payacct:${email}` },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: `Pay ${label}`, userType: "visitor" }),
  });
  const body = await res.json() as { token: string; user: { id: string } };
  assert.ok(body.token, JSON.stringify(body));
  userIds.push(body.user.id);
  return { token: body.token, email, userId: body.user.id };
}

async function newOrganizer(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `payacct-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  return organizer;
}

async function connect(token: string, organizerId: string, body: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/api/organizer/payment-account/${organizerId}`, { method: "PUT", headers: auth(token), body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() as { error?: string; code?: string; account?: Record<string, unknown> & { id: string; webhookUrl: string; mode: string; status: string } } };
}

async function paidConference(token: string, price: number) {
  const res = await fetch(`${baseUrl}/api/events`, {
    method: "POST",
    headers: auth(token),
    body: JSON.stringify({ eventType: "CONFERENCE", title: `Pay acct conference ${ts}`, status: "DRAFT", visibility: "public", venue: "Hall A", city: "Pune", startDate: "2027-03-01", endDate: "2027-03-02" }),
  });
  const body = await res.json() as { event: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  eventIds.push(body.event.id);
  await prisma.event.update({ where: { id: body.event.id }, data: { status: "PUBLISHED" } });
  await prisma.eventModuleEnablement.upsert({
    where: { eventId_moduleType: { eventId: body.event.id, moduleType: "TICKETING" } },
    create: { eventId: body.event.id, moduleType: "TICKETING", enabled: true },
    update: { enabled: true },
  });
  const ticketType = await prisma.eventTicketType.create({ data: { eventId: body.event.id, name: "General", capacity: 100, maxPerOrder: 5, price, status: "ACTIVE" } });
  return { eventId: body.event.id, ticketTypeId: ticketType.id };
}

async function buyTicket(ticketTypeId: string, label: string) {
  const visitor = await signup(label);
  const held = await fetch(`${baseUrl}/api/event-ticket-reservations`, {
    method: "POST",
    headers: auth(visitor.token),
    body: JSON.stringify({ eventTicketTypeId: ticketTypeId, attendeeName: "Pay Visitor", attendeeEmail: visitor.email, quantity: 1 }),
  });
  const heldBody = await held.json() as { reservation: { id: string } };
  assert.equal(held.status, 201, JSON.stringify(heldBody));
  const res = await fetch(`${baseUrl}/api/event-ticket-orders`, { method: "POST", headers: auth(visitor.token), body: JSON.stringify({ reservationId: heldBody.reservation.id }) });
  const body = await res.json() as { payment: { id: string } };
  assert.equal(res.status, 201, JSON.stringify(body));
  return prisma.payment.findUniqueOrThrow({ where: { id: body.payment.id } });
}

function capturedWebhook(payment: { providerOrderId: string | null; amount: unknown; currency: string }, secret: string) {
  const providerPaymentId = `mock_pay_${crypto.randomUUID()}`;
  const raw = JSON.stringify({
    eventId: `payment.captured:${providerPaymentId}`,
    eventType: "payment.captured",
    providerOrderId: payment.providerOrderId,
    providerPaymentId,
    amount: Number(payment.amount),
    currency: payment.currency,
    outcome: "paid",
  });
  return { raw, signature: crypto.createHmac("sha256", secret).update(raw).digest("hex") };
}

async function postWebhook(path: string, hook: { raw: string; signature: string }) {
  const res = await fetch(`${baseUrl}/api/webhooks/payments/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-mock-signature": hook.signature },
    body: hook.raw,
  });
  return { status: res.status, body: await res.json() as { error?: string } };
}

test("secrets are encrypted with authenticated encryption and key ids map to a mode", () => {
  const sealed = encryptSecret(KEY_SECRET);
  assert.notEqual(sealed, KEY_SECRET);
  assert.ok(!sealed.includes(KEY_SECRET));
  assert.equal(decryptSecret(sealed), KEY_SECRET);
  assert.notEqual(encryptSecret(KEY_SECRET), sealed, "a fresh IV every time");
  const [v, iv, tag, body] = sealed.split(":");
  const tampered = [v, iv, tag, Buffer.from(Buffer.from(body, "base64").map((b) => b ^ 1)).toString("base64")].join(":");
  assert.throws(() => decryptSecret(tampered), "tampered ciphertext is rejected");
  assert.equal(modeFromKeyId("rzp_test_ABCDEFGH1234"), "test");
  assert.equal(modeFromKeyId("rzp_live_ABCDEFGH1234"), "live");
  assert.equal(modeFromKeyId("sk_live_123"), null);
});

test("only the organizer's owner can connect; secrets are never returned or logged", async () => {
  const owner = await newOrganizer("owner");
  const other = await newOrganizer("other");
  const finance = await signup("finance");
  await prisma.organizerMembership.create({ data: { organizerId: owner.organizerId, userId: finance.userId, role: "finance", status: "active" } });

  const valid = { keyId: `rzp_test_Own${ts}`.slice(0, 30), keySecret: KEY_SECRET, webhookSecret: "whsec-owner-123" };
  assert.equal((await connect(finance.token, owner.organizerId, valid)).status, 403, "finance can see money but cannot redirect it");
  assert.equal((await connect(other.token, owner.organizerId, valid)).status, 403, "another organizer cannot set this organizer's account");
  assert.equal((await connect(owner.token, owner.organizerId, { ...valid, keyId: "not-a-key" })).status, 400);
  assert.equal((await connect(owner.token, owner.organizerId, { ...valid, extra: "x" })).status, 400, "unknown fields are refused");

  const created = await connect(owner.token, owner.organizerId, valid);
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const text = JSON.stringify(created.body);
  assert.ok(!text.includes(KEY_SECRET) && !text.includes("whsec-owner-123"), "no secret in the response");
  assert.ok(!("keySecretEncrypted" in created.body.account!), "no ciphertext in the response either");
  assert.equal(created.body.account!.mode, "test");
  assert.match(created.body.account!.webhookUrl, new RegExp(`/api/webhooks/payments/razorpay/accounts/${created.body.account!.id}$`));

  const stored = await prisma.organizerPaymentAccount.findUniqueOrThrow({ where: { organizerId: owner.organizerId } });
  assert.ok(!stored.keySecretEncrypted.includes(KEY_SECRET));
  assert.equal(decryptSecret(stored.keySecretEncrypted), KEY_SECRET);

  const audit = await prisma.auditLog.findFirst({ where: { entityId: stored.id, action: "paymentAccount.connected" } });
  assert.ok(audit);
  assert.ok(!JSON.stringify(audit.metadata).includes(KEY_SECRET));

  // Finance can view the status.
  const view = await fetch(`${baseUrl}/api/organizer/payment-account`, { headers: auth(finance.token) });
  const viewBody = await view.json() as { organizers: Array<{ organizer: { id: string }; canManage: boolean; account: { status: string } | null }> };
  assert.equal(view.status, 200);
  const row = viewBody.organizers.find((r) => r.organizer.id === owner.organizerId);
  assert.equal(row?.canManage, false);
  assert.equal(row?.account?.status, "connected");
  assert.ok(!JSON.stringify(viewBody).includes(KEY_SECRET));
});

test("payments open on the organizer's own account, and a webhook only moves payments on its own account", async () => {
  const a = await newOrganizer("acct-a");
  const b = await newOrganizer("acct-b");
  const connectedA = await connect(a.token, a.organizerId, { keyId: "rzp_test_AcctA12345", keySecret: KEY_SECRET, webhookSecret: "whsec-account-a" });
  const connectedB = await connect(b.token, b.organizerId, { keyId: "rzp_test_AcctB12345", keySecret: KEY_SECRET, webhookSecret: "whsec-account-b" });
  assert.equal(connectedA.status, 201);
  assert.equal(connectedB.status, 201);
  const accountA = connectedA.body.account!.id;
  const accountB = connectedB.body.account!.id;

  const { ticketTypeId } = await paidConference(a.token, 500);
  const payment = await buyTicket(ticketTypeId, "acct-a-buyer");
  assert.equal(payment.paymentAccountId, accountA, "organizer A's money goes to organizer A's account");
  assert.ok(payment.providerOrderId);

  // The platform's webhook endpoint cannot settle a payment taken on an organizer account.
  const viaPlatform = await postWebhook("mock", capturedWebhook(payment, PLATFORM_MOCK_SECRET));
  assert.equal(viaPlatform.status, 400);
  assert.equal(viaPlatform.body.error, "Payment account mismatch");

  // Organizer B's account, signed with B's own secret, cannot touch A's payment.
  const viaB = await postWebhook(`mock/accounts/${accountB}`, capturedWebhook(payment, "whsec-account-b"));
  assert.equal(viaB.status, 400);
  assert.equal(viaB.body.error, "Payment account mismatch");

  // A's endpoint refuses anything not signed with A's secret.
  const forged = await postWebhook(`mock/accounts/${accountA}`, capturedWebhook(payment, PLATFORM_MOCK_SECRET));
  assert.equal(forged.status, 400);
  assert.equal(forged.body.error, "Invalid webhook signature");

  assert.equal((await postWebhook(`mock/accounts/${crypto.randomUUID()}`, capturedWebhook(payment, "whsec-account-a"))).status, 404);
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, "created", "nothing above moved the payment");

  const genuine = await postWebhook(`mock/accounts/${accountA}`, capturedWebhook(payment, "whsec-account-a"));
  assert.equal(genuine.status, 200, JSON.stringify(genuine.body));
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status, "paid");

  // Swapping to a different Razorpay account after taking payments would strand refunds.
  const swap = await connect(a.token, a.organizerId, { keyId: "rzp_test_Different99", keySecret: KEY_SECRET, webhookSecret: "whsec-new" });
  assert.equal(swap.status, 409);
  assert.equal(swap.body.code, "PAYMENT_ACCOUNT_HAS_PAYMENTS");
  // Re-entering keys for the same account is fine.
  assert.equal((await connect(a.token, a.organizerId, { keyId: "rzp_test_AcctA12345", keySecret: "rotatedSecret999", webhookSecret: "whsec-account-a" })).status, 200);

  // After disconnecting, new payments no longer use the account (dev/test falls back to the platform gateway).
  const disconnected = await fetch(`${baseUrl}/api/organizer/payment-account/${a.organizerId}/disconnect`, { method: "POST", headers: auth(a.token) });
  assert.equal(disconnected.status, 200);
  const later = await buyTicket(ticketTypeId, "acct-a-later");
  assert.equal(later.paymentAccountId, null);
  // The earlier payment still points at its own account for refunds and webhooks.
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).paymentAccountId, accountA);
});

test("in production, paid checkout needs a connected live account", async () => {
  const organizer = await newOrganizer("prod");
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    await assert.rejects(resolveCheckoutAccount(organizer.organizerId), (error: unknown) => error instanceof PaymentAccountError && error.code === "PAYMENT_ACCOUNT_NOT_CONNECTED");
    await prisma.organizerPaymentAccount.create({
      data: { organizerId: organizer.organizerId, keyId: "rzp_test_Prod123456", keySecretEncrypted: "v1:x:y:z", webhookSecretEncrypted: "v1:x:y:z", mode: "test" },
    });
    await assert.rejects(resolveCheckoutAccount(organizer.organizerId), (error: unknown) => error instanceof PaymentAccountError && error.code === "PAYMENT_ACCOUNT_TEST_MODE_IN_PRODUCTION");
  } finally {
    process.env.NODE_ENV = previous;
  }
});
