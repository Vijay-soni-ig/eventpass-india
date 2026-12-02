import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const email = `platform-payments-${Date.now()}@example.com`;
const password = "StrongPassword123!";
const visitorEmail = `platform-payments-visitor-${Date.now()}@example.com`;
const marker = `pplist${Date.now()}`;
const createdPaymentIds: string[] = [];
let userId = "";
let token = "";
let visitorToken = "";

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, fullName: "Payments List Admin", userType: "visitor" }),
  });
  const body = await signup.json();
  assert.equal(signup.status, 201, JSON.stringify(body));
  userId = body.user.id;
  await prisma.user.update({ where: { id: userId }, data: { platformRole: "super_admin" } });
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  token = (await login.json()).token;

  const visitorSignup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: visitorEmail, password, fullName: "Payments List Visitor", userType: "visitor" }),
  });
  visitorToken = (await visitorSignup.json()).token;

  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  for (let i = 0; i < 3; i++) {
    const payment = await prisma.payment.create({
      data: {
        amount: 100 + i,
        baseAmount: 100 + i,
        organizerAmount: 100 + i,
        provider: "test",
        providerOrderId: `${marker}-order-${i}`,
        status: i === 2 ? "failed" : "paid",
        pricingVersionId: pricingVersion.id,
      },
    });
    createdPaymentIds.push(payment.id);
  }
});

after(async () => {
  await prisma.payment.deleteMany({ where: { id: { in: createdPaymentIds } } });
  await prisma.user.deleteMany({ where: { email: { in: [email, visitorEmail] } } });
  await stop();
  await prisma.$disconnect();
});

const get = (path: string, auth = token) => fetch(`${baseUrl}/api/platform/payments${path}`, { headers: { Authorization: `Bearer ${auth}` } });

test("platform payments list supports search, status filter and pagination", async () => {
  const searched = await (await get(`?search=${marker}`)).json();
  assert.equal(searched.total, 3, "search by gateway reference finds the three seeded payments");

  const failedOnly = await (await get(`?search=${marker}&status=failed`)).json();
  assert.equal(failedOnly.total, 1);
  assert.equal(failedOnly.payments[0].status, "failed");

  const pageOne = await (await get(`?search=${marker}&page=1&pageSize=2`)).json();
  const pageTwo = await (await get(`?search=${marker}&page=2&pageSize=2`)).json();
  assert.equal(pageOne.payments.length, 2);
  assert.equal(pageTwo.payments.length, 1);
  assert.equal(pageOne.total, 3);
  const ids = new Set([...pageOne.payments, ...pageTwo.payments].map((p: { id: string }) => p.id));
  assert.equal(ids.size, 3, "pages must not overlap");
});

test("platform payments list rejects bad filters and non-admins, and keeps the legacy shape without paging params", async () => {
  assert.equal((await get("?status=bogus")).status, 400);
  assert.equal((await get("?pageSize=100000")).status, 400);
  assert.equal((await get("", visitorToken)).status, 403);
  const legacy = await (await get("?status=paid")).json();
  assert.ok(Array.isArray(legacy.payments));
  assert.ok(legacy.payments.length <= 200);
});
