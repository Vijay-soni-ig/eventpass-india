-- Admin refunds of plan purchases (2026-12-04). Additive only.
ALTER TYPE "PlanPurchaseStatus" ADD VALUE IF NOT EXISTS 'refunded';
ALTER TYPE "ReferralCreditStatus" ADD VALUE IF NOT EXISTS 'revoked';
ALTER TABLE "plan_purchases" ADD COLUMN IF NOT EXISTS "refundedAt" TIMESTAMP(3);
