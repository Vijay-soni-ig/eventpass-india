import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { applyPaymentOutcome, createPaymentRecord } from "../src/lib/paymentService";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers, createStall } from "./helpers/entitlementFixtures";

// Regression (BUG-04): logins, password changes, application decisions, stall reservations and payment
// captures were not written to the audit log.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

async function actions(where: Record<string, unknown>) {
  const rows = await prisma.auditLog.findMany({ where, select: { action: true, metadata: true } });
  return rows.map((row) => row.action);
}

test("auth events are audited without storing the attempted email or password", async () => {
  const email = `audit-auth-${ts}@example.com`;
  const key = { "X-Test-Rate-Limit-Key": `audit-auth-${ts}` };
  const signup = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...key },
    body: JSON.stringify({ email, password: "TestPassword123!", fullName: "Audit Auth", userType: "visitor" }),
  }).then((r) => r.json());
  const userId = signup.user.id as string;

  const bad = await fetch(baseUrl + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", ...key }, body: JSON.stringify({ email, password: "WrongPassword123!" }) });
  assert.equal(bad.status, 401);
  const unknown = await fetch(baseUrl + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", ...key }, body: JSON.stringify({ email: `nobody-${ts}@example.com`, password: "WrongPassword123!" }) });
  assert.equal(unknown.status, 401);
  const good = await fetch(baseUrl + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", ...key }, body: JSON.stringify({ email, password: "TestPassword123!" }) }).then((r) => r.json());
  const change = await fetch(baseUrl + "/api/auth/change-password", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + good.token, ...key },
    body: JSON.stringify({ currentPassword: "TestPassword123!", newPassword: "NewTestPassword456!" }),
  }).then((r) => r.json());
  assert.ok(change.token);

  const recorded = await actions({ actorUserId: userId });
  for (const action of ["auth.signup", "auth.login_failed", "auth.login", "auth.password_changed"]) {
    assert.ok(recorded.includes(action), `${action} missing from ${JSON.stringify(recorded)}`);
  }
  // Nothing in the audit rows may contain the password or the unknown email that was typed.
  const everything = JSON.stringify(await prisma.auditLog.findMany({ where: { action: { startsWith: "auth." } }, orderBy: { createdAt: "desc" }, take: 50 }));
  assert.ok(!everything.includes("WrongPassword123!"));
  assert.ok(!everything.includes(`nobody-${ts}@example.com`));
});

test("application decisions, stall reservations and payment captures are audited", async () => {
  const org = await bootstrapOrganizer(baseUrl, "auditmoney", ts);
  organizerIds.push(org.organizerId);
  const stall = await createStall(baseUrl, org.token, org.firstExhibitionId, 5000);
  assert.equal(stall.status, 201);
  const exhibitor = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "auditmoney-exh", ts);
  const approved = await approveParticipation(baseUrl, org.token, org.firstExhibitionId, exhibitor.participationId);
  assert.equal(approved.status, 200);
  assert.ok((await actions({ entityId: exhibitor.participationId })).includes("exhibitor_application.approved"));

  const reserve = await fetch(`${baseUrl}/api/exhibitor/participations/${exhibitor.participationId}/stall`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${exhibitor.token}` },
    body: JSON.stringify({ stallId: stall.body.stall.id }),
  });
  assert.equal(reserve.status, 200, await reserve.clone().text());
  assert.ok((await actions({ entityId: stall.body.stall.id })).includes("stall.reserved"));

  const { payment } = await createPaymentRecord({ baseAmount: 1000, organizerId: org.organizerId });
  const outcome = await applyPaymentOutcome(payment.id, "paid", { providerPaymentId: `pay_audit_${ts}` });
  assert.equal(outcome.applied, true);
  // A repeated callback is not a second state change and must not write a second entry.
  await applyPaymentOutcome(payment.id, "paid", { providerPaymentId: `pay_audit_${ts}` });
  const paymentRows = await prisma.auditLog.findMany({ where: { entityType: "Payment", entityId: payment.id } });
  assert.deepEqual(paymentRows.map((row) => row.action), ["payment.paid"]);
});
