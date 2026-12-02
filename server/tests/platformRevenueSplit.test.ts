import assert from "node:assert/strict";
import { test, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { getPlatformDashboard } from "../src/lib/analyticsService";

// Isolated far-future window so rows from other tests never fall inside it.
const from = new Date("2037-03-01T00:00:00Z");
const to = new Date("2037-03-31T23:59:59Z");
const created: string[] = [];

after(async () => {
  await prisma.payment.deleteMany({ where: { id: { in: created } } });
});

test("platform dashboard separates gross revenue, refunds, net revenue and platform earnings", async () => {
  const pricingVersion = await prisma.pricingVersion.findFirstOrThrow({ where: { active: true } });
  const rows = [
    { status: "paid", amount: 1000, refunded: 0, fee: 50 },
    { status: "partially_refunded", amount: 500, refunded: 200, fee: 25 },
    { status: "refunded", amount: 300, refunded: 300, fee: 15 },
    { status: "failed", amount: 400, refunded: 0, fee: 20 },
  ] as const;
  for (const row of rows) {
    const payment = await prisma.payment.create({
      data: {
        amount: row.amount,
        baseAmount: row.amount,
        organizerAmount: row.amount - row.fee,
        platformRevenueAmount: row.fee,
        refundedAmount: row.refunded,
        status: row.status,
        provider: "test",
        pricingVersionId: pricingVersion.id,
        createdAt: new Date("2037-03-10T10:00:00Z"),
      },
    });
    created.push(payment.id);
  }

  const { kpis } = await getPlatformDashboard({ from, to, granularity: "day" });

  assert.equal(kpis.grossRevenue.current, 1800, "gross counts collected payments incl. partially/fully refunded, excludes failed");
  assert.equal(kpis.refunds.current, 500);
  assert.equal(kpis.netRevenue.current, 1300);
  assert.equal(kpis.platformEarnings.current, 90);
  // Legacy metric is unchanged: only payments still in "paid" state.
  assert.equal(kpis.revenue.current, 1000);
});
