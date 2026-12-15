import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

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

const headers = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Test-Rate-Limit-Key": `plan-invoice-${Math.random()}` });
async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: headers(token), body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

test("a paid plan purchase has an invoice for its own organizer only; unpaid has none", async () => {
  const a = await bootstrapOrganizer(baseUrl, "plan-invoice-a", ts);
  const b = await bootstrapOrganizer(baseUrl, "plan-invoice-b", ts);
  organizerIds.push(a.organizerId, b.organizerId);

  const bought = await call(a.token, "POST", `/api/organizer/subscription/${a.organizerId}/purchase`, { planCode: "starter" });
  assert.equal(bought.status, 201, JSON.stringify(bought.body));
  const purchaseId = bought.body.purchase.id as string;
  const path = (org: string) => `/api/organizer/subscription/${org}/purchases/${purchaseId}/invoice`;

  // Not paid yet.
  assert.equal((await call(a.token, "GET", path(a.organizerId))).status, 409);

  const paid = await call(a.token, "POST", `/api/payments/${bought.body.payment.id}/mock-complete`, { outcome: "success" });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));

  const ok = await call(a.token, "GET", path(a.organizerId));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const invoice = ok.body.invoice;
  assert.equal(invoice.status, "paid");
  assert.match(invoice.invoiceNumber, /^PLAN-/);
  assert.equal(invoice.tax, null);
  assert.equal(invoice.lines.length, 1);
  assert.equal(invoice.total, Number(bought.body.purchase.amount));

  // Another organizer cannot read it, neither through their own id nor through the owner's id.
  assert.equal((await call(b.token, "GET", path(b.organizerId))).status, 404);
  assert.equal((await call(b.token, "GET", path(a.organizerId))).status, 403);
});
