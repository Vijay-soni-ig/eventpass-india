import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";

after(async () => {
  await prisma.$disconnect();
});

// Plan #1 — the launch plan catalogue (2026-12-03 migration
// 20261203220000_launch_plan_catalogue), with the pricing v2 limits from
// 20261228090000_pricing_v2_plans.
test("Free, Starter, Growth, Growth Annual and Enterprise plans exist, are active, and have the specified limits", async () => {
  const free = await prisma.plan.findUnique({ where: { id: "plan-free" } });
  assert.ok(free, "plan-free must exist");
  assert.equal(free!.active, true);
  assert.equal(Number(free!.price), 0);
  assert.equal(free!.eventLimit, 1);
  assert.equal(free!.visitorLimit, 300);
  assert.equal(free!.exhibitorLimit, 20);
  assert.equal(free!.stallLimit, 20);
  assert.equal(free!.teamMemberLimit, 2);
  assert.equal(free!.attendeePerEventLimit, 300);

  const starter = await prisma.plan.findUnique({ where: { id: "plan-starter" } });
  assert.ok(starter, "plan-starter must exist");
  assert.equal(starter!.active, true);
  assert.equal(Number(starter!.price), 14999);
  assert.equal(starter!.eventLimit, 1);
  assert.equal(starter!.visitorLimit, 3000);
  assert.equal(starter!.exhibitorLimit, 150);
  assert.equal(starter!.stallLimit, 150);
  assert.equal(starter!.attendeePerEventLimit, 3000);
  assert.equal(starter!.teamMemberLimit, 5);

  const growth = await prisma.plan.findUnique({ where: { id: "plan-growth" } });
  assert.ok(growth, "plan-growth must exist");
  assert.equal(growth!.active, true);
  assert.equal(Number(growth!.price), 24999);
  assert.equal(growth!.eventLimit, 5);
  assert.equal(growth!.visitorLimit, 10000);
  assert.equal(growth!.exhibitorLimit, 500);
  assert.equal(growth!.stallLimit, 500);
  assert.equal(growth!.attendeePerEventLimit, 10000);
  assert.equal(growth!.teamMemberLimit, 15);

  const growthAnnual = await prisma.plan.findUnique({ where: { id: "plan-growth-annual" } });
  assert.ok(growthAnnual, "plan-growth-annual must exist");
  assert.equal(growthAnnual!.active, true);
  assert.equal(growthAnnual!.billingInterval, "yearly");
  assert.equal(Number(growthAnnual!.price), 149000);
  assert.equal(growthAnnual!.eventLimit, 12);
  assert.equal(growthAnnual!.visitorLimit, 10000);
  assert.equal(growthAnnual!.exhibitorLimit, 500);
  assert.equal(growthAnnual!.stallLimit, 500);
  assert.equal(growthAnnual!.teamMemberLimit, 15);

  const enterprise = await prisma.plan.findUnique({ where: { id: "plan-enterprise" } });
  assert.ok(enterprise, "plan-enterprise must exist");
  assert.equal(enterprise!.active, true);
  // Nullable limit fields = unlimited, per this schema's own established
  // convention (see Plan's doc comment in schema.prisma) — not an invented
  // large number.
  assert.equal(enterprise!.eventLimit, null);
  assert.equal(enterprise!.visitorLimit, null);
  assert.equal(enterprise!.exhibitorLimit, null);
  assert.equal(enterprise!.stallLimit, null);
  assert.equal(enterprise!.teamMemberLimit, null);
  assert.equal(enterprise!.attendeePerEventLimit, null);
});

test("pricing v2 adds Basic and the Events plans with their limits", async () => {
  const basic = await prisma.plan.findUniqueOrThrow({ where: { id: "plan-basic" } });
  assert.equal(basic.code, "basic");
  assert.equal(basic.active, true);
  assert.equal(Number(basic.price), 4999);
  assert.deepEqual([basic.eventLimit, basic.visitorLimit, basic.exhibitorLimit, basic.stallLimit, basic.teamMemberLimit, basic.attendeePerEventLimit], [1, 1000, 50, 50, 3, 1000]);

  for (const [id, code, price, interval] of [["plan-events-monthly", "events_monthly", 1999, "monthly"], ["plan-events-yearly", "events_yearly", 19999, "yearly"]] as const) {
    const plan = await prisma.plan.findUniqueOrThrow({ where: { id } });
    assert.equal(plan.code, code);
    assert.equal(plan.active, true);
    assert.equal(Number(plan.price), price);
    assert.equal(plan.billingInterval, interval);
    // Unlimited events, 500 attendees each, no exhibitions or stalls.
    assert.deepEqual([plan.eventLimit, plan.visitorLimit, plan.exhibitorLimit, plan.stallLimit, plan.teamMemberLimit, plan.attendeePerEventLimit], [null, null, 0, 0, 3, 500]);
    assert.equal((plan.features as Record<string, unknown>).exhibition_management, false);
  }
});

// Plan #2 — the pre-existing placeholder must never be mistaken for a real offer.
test("plan-custom-unconfigured remains an inactive FK placeholder, not a real commercial plan", async () => {
  const placeholder = await prisma.plan.findUnique({ where: { id: "plan-custom-unconfigured" } });
  assert.ok(placeholder, "the Phase 19A placeholder plan must still exist, untouched");
  assert.equal(placeholder!.active, false, "the placeholder must remain inactive so it is never assignable as a real plan");
  assert.equal(Number(placeholder!.price), 0);

  // Only the real catalogue plans should ever be active.
  const activePlans = await prisma.plan.findMany({ where: { active: true }, select: { id: true } });
  const activeIds = activePlans.map((p) => p.id).sort();
  assert.deepEqual(activeIds, ["plan-basic", "plan-enterprise", "plan-events-monthly", "plan-events-yearly", "plan-free", "plan-growth", "plan-growth-annual", "plan-starter"]);
});

// Plan #3 — the feature contract (Phase 20B Section 2): all three real
// plans expose the same core feature set, differentiated only by volume
// limits and support level.
test("every real plan shares the same core feature contract", async () => {
  const [free, starter, growth, growthAnnual, enterprise] = await Promise.all([
    prisma.plan.findUniqueOrThrow({ where: { id: "plan-free" } }),
    prisma.plan.findUniqueOrThrow({ where: { id: "plan-starter" } }),
    prisma.plan.findUniqueOrThrow({ where: { id: "plan-growth" } }),
    prisma.plan.findUniqueOrThrow({ where: { id: "plan-growth-annual" } }),
    prisma.plan.findUniqueOrThrow({ where: { id: "plan-enterprise" } }),
  ]);

  const coreFeatures = [
    "exhibition_management", "stall_management", "ticket_management", "exhibitor_management",
    "visitor_registration", "qr_checkin", "lead_management", "analytics", "documents",
    "team_management", "refunds", "payments",
  ];

  for (const plan of [free, starter, growth, growthAnnual, enterprise]) {
    const features = plan.features as Record<string, unknown>;
    for (const key of coreFeatures) {
      assert.equal(features[key], true, `${plan.code} must have "${key}": true — core functionality stays free/equal at every tier`);
    }
  }

  // Support level is the one dimension that legitimately differs.
  assert.equal((free.features as Record<string, unknown>).supportLevel, "community");
  assert.equal((starter.features as Record<string, unknown>).supportLevel, "community");
  assert.equal((growthAnnual.features as Record<string, unknown>).supportLevel, "priority");
  assert.equal((growth.features as Record<string, unknown>).supportLevel, "priority");
  assert.equal((enterprise.features as Record<string, unknown>).supportLevel, "dedicated");
});
