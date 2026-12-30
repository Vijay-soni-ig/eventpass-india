import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
let token: string;
let original: { id: string; name: string; price: unknown; eventLimit: number | null; description: string | null; active: boolean };

const call = (method: string, path: string, body?: unknown, auth = token) =>
  fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "platform-plan-catalogue-login" },
    body: JSON.stringify({ email: "platform.admin@eventpass.test", password: "DevPassword123!" }),
  });
  token = (await login.json()).token as string;
  original = await prisma.plan.findUniqueOrThrow({ where: { id: "plan-growth" } });
});

after(async () => {
  await prisma.plan.update({
    where: { id: original.id },
    data: { name: original.name, price: original.price as never, eventLimit: original.eventLimit, description: original.description, active: original.active },
  });
  await stop();
  await prisma.$disconnect();
});

test("plan catalogue is platform-admin only", async () => {
  assert.equal((await call("GET", "/api/platform/plan-catalogue", undefined, "")).status, 401);
});

test("admin can edit a plan's price and limits; bad input and required plans are refused; edits are audited", async () => {
  const list = await call("GET", "/api/platform/plan-catalogue");
  assert.equal(list.status, 200);
  assert.ok(list.body.plans.some((p: { id: string }) => p.id === "plan-growth"));

  const ok = await call("PATCH", "/api/platform/plan-catalogue/plan-growth", { price: 19999, eventLimit: null, name: "Growth Plus" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.plan.price, 19999);
  assert.equal(ok.body.plan.eventLimit, null);
  const row = await prisma.plan.findUniqueOrThrow({ where: { id: "plan-growth" } });
  assert.equal(Number(row.price), 19999);

  assert.equal((await call("PATCH", "/api/platform/plan-catalogue/plan-growth", { price: -1 })).status, 400);
  assert.equal((await call("PATCH", "/api/platform/plan-catalogue/plan-growth", { eventLimit: 1.5 })).status, 400);
  assert.equal((await call("PATCH", "/api/platform/plan-catalogue/plan-growth", {})).status, 400);
  assert.equal((await call("PATCH", "/api/platform/plan-catalogue/nope", { price: 1 })).status, 404);
  assert.equal((await call("PATCH", "/api/platform/plan-catalogue/plan-free", { active: false })).status, 409);

  assert.ok(await prisma.auditLog.findFirst({ where: { action: "platform.plan_updated", entityId: "plan-growth" } }));
});

test("the website text and the recommended mark are edited here, validated, and shown to visitors", async () => {
  const before = await prisma.plan.findMany({ select: { id: true, name: true, active: true, websiteTagline: true, websitePoints: true, websiteSupport: true, recommended: true } });
  try {
    const patch = (id: string, body: unknown) => call("PATCH", `/api/platform/plan-catalogue/${id}`, body);
    const publicPlans = async () => (await call("GET", "/api/pricing/plans", undefined, "")).body.plans as Array<Record<string, unknown>>;
    const starting = await publicPlans();
    assert.deepEqual(starting.filter((p) => p.recommended).map((p) => p.code).sort(), ["events_monthly", "starter"]);

    const edit = await patch("plan-basic", { name: "Local", websiteTagline: "For your town", websitePoints: ["One", "Two"], websiteSupport: "Chat", recommended: true });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    const plans = await publicPlans();
    const basic = plans.find((p) => p.code === "basic")!;
    assert.deepEqual([basic.name, basic.tagline, basic.points, basic.support, basic.recommended], ["Local", "For your town", ["One", "Two"], "Chat", true]);
    assert.equal(basic.description, undefined, "the internal note stays internal");
    // One recommendation among plans with stalls; the one for events without stalls is its own.
    assert.deepEqual(plans.filter((p) => p.recommended).map((p) => p.code).sort(), ["basic", "events_monthly"]);

    assert.equal((await patch("plan-growth", { active: false })).status, 200);
    assert.ok(!(await publicPlans()).some((p) => p.code === "growth"), "a plan that is off is not on the website");

    assert.equal((await patch("plan-basic", { websiteTagline: "x".repeat(81) })).status, 400);
    assert.equal((await patch("plan-basic", { websitePoints: Array(7).fill("x") })).status, 400);
    assert.equal((await patch("plan-basic", { websitePoints: [""] })).status, 400);
  } finally {
    for (const { id, ...data } of before) await prisma.plan.update({ where: { id }, data });
  }
});
