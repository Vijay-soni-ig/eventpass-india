import { prisma } from "./prisma";
import { endLapsedPlan, FREE_PLAN_ID } from "./planPurchaseSettlement";

/**
 * Sweep that ends paid plans whose 12-month period is over, so the stored
 * subscription, admin screens and audit trail match what entitlements
 * already enforce (entitlementService treats a lapsed plan as Free at read
 * time, so limits are right even before this runs). Runs from the API
 * process's expiry loop.
 */
export async function endLapsedPlans(options: { batchSize?: number; now?: Date } = {}) {
  const now = options.now ?? new Date();
  const batchSize = options.batchSize ?? 200;
  // Only each organizer's newest subscription row counts, same as entitlements.
  const rows = await prisma.$queryRaw<Array<{ organizerId: string }>>`
    SELECT ls."organizerId" FROM (
      SELECT DISTINCT ON (s."organizerId") s."organizerId", s.status, s."planId", s."currentPeriodEnd"
      FROM "subscriptions" s
      ORDER BY s."organizerId", s."createdAt" DESC
    ) ls
    WHERE ls.status = 'active' AND ls."planId" <> ${FREE_PLAN_ID} AND ls."currentPeriodEnd" IS NOT NULL AND ls."currentPeriodEnd" <= ${now}
    LIMIT ${batchSize}`;

  let endedCount = 0;
  for (const { organizerId } of rows) {
    try {
      const change = await prisma.$transaction((tx) => endLapsedPlan(tx, organizerId, now));
      if (change) endedCount += 1;
    } catch (error) {
      console.error(JSON.stringify({ event: "plan_period_end_failed", organizerId, error: error instanceof Error ? error.message : String(error) }));
    }
  }
  return { endedCount };
}
