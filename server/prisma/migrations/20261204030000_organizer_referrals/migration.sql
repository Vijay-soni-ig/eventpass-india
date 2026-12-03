-- Organizer referrals: each organizer's shareable code, who referred whom,
-- and INR 5,000 credits earned on the referred organizer's first paid plan.
-- Additive only.

-- CreateEnum
CREATE TYPE "ReferralCreditStatus" AS ENUM ('available', 'reserved', 'redeemed');

-- AlterTable
ALTER TABLE "organizers" ADD COLUMN     "referralCode" TEXT,
ADD COLUMN     "referredAt" TIMESTAMP(3),
ADD COLUMN     "referredByOrganizerId" TEXT;

-- AlterTable
ALTER TABLE "plan_purchases" ADD COLUMN     "referralCreditAmount" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "referral_credits" (
    "id" TEXT NOT NULL,
    "referrerOrganizerId" TEXT NOT NULL,
    "referredOrganizerId" TEXT NOT NULL,
    "earnedFromPurchaseId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "status" "ReferralCreditStatus" NOT NULL DEFAULT 'available',
    "reservedForPurchaseId" TEXT,
    "redeemedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "referral_credits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "referral_credits_referredOrganizerId_key" ON "referral_credits"("referredOrganizerId");

-- CreateIndex
CREATE UNIQUE INDEX "referral_credits_earnedFromPurchaseId_key" ON "referral_credits"("earnedFromPurchaseId");

-- CreateIndex
CREATE INDEX "referral_credits_referrerOrganizerId_status_idx" ON "referral_credits"("referrerOrganizerId", "status");

-- CreateIndex
CREATE INDEX "referral_credits_reservedForPurchaseId_idx" ON "referral_credits"("reservedForPurchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "organizers_referralCode_key" ON "organizers"("referralCode");

-- AddForeignKey
ALTER TABLE "organizers" ADD CONSTRAINT "organizers_referredByOrganizerId_fkey" FOREIGN KEY ("referredByOrganizerId") REFERENCES "organizers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral_credits" ADD CONSTRAINT "referral_credits_referrerOrganizerId_fkey" FOREIGN KEY ("referrerOrganizerId") REFERENCES "organizers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral_credits" ADD CONSTRAINT "referral_credits_referredOrganizerId_fkey" FOREIGN KEY ("referredOrganizerId") REFERENCES "organizers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

