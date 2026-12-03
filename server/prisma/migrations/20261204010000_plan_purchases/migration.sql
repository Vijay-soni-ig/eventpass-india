-- In-app plan purchases (organizer pays ExhibitTix for a plan) and the
-- founding-organizer launch offer (first 50 organizers). Additive only.

-- CreateEnum
CREATE TYPE "PlanPurchaseStatus" AS ENUM ('pending', 'paid', 'failed', 'cancelled');

-- CreateTable
CREATE TABLE "plan_purchases" (
    "id" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "purchasedByUserId" TEXT NOT NULL,
    "paymentId" TEXT,
    "status" "PlanPurchaseStatus" NOT NULL DEFAULT 'pending',
    "listPrice" DECIMAL(10,2) NOT NULL,
    "discountAmount" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "offerCode" TEXT,
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plan_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "founding_organizers" (
    "organizerId" TEXT NOT NULL,
    "slotNumber" INTEGER NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "discountEndsAt" TIMESTAMP(3) NOT NULL,
    "freeGrowthUsedAt" TIMESTAMP(3),

    CONSTRAINT "founding_organizers_pkey" PRIMARY KEY ("organizerId")
);

-- CreateIndex
CREATE UNIQUE INDEX "plan_purchases_paymentId_key" ON "plan_purchases"("paymentId");

-- CreateIndex
CREATE INDEX "plan_purchases_organizerId_createdAt_idx" ON "plan_purchases"("organizerId", "createdAt");

-- CreateIndex
CREATE INDEX "plan_purchases_planId_idx" ON "plan_purchases"("planId");

-- CreateIndex
CREATE INDEX "plan_purchases_status_idx" ON "plan_purchases"("status");

-- CreateIndex
CREATE UNIQUE INDEX "founding_organizers_slotNumber_key" ON "founding_organizers"("slotNumber");

-- AddForeignKey
ALTER TABLE "plan_purchases" ADD CONSTRAINT "plan_purchases_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_purchases" ADD CONSTRAINT "plan_purchases_planId_fkey" FOREIGN KEY ("planId") REFERENCES "plans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_purchases" ADD CONSTRAINT "plan_purchases_purchasedByUserId_fkey" FOREIGN KEY ("purchasedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_purchases" ADD CONSTRAINT "plan_purchases_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "founding_organizers" ADD CONSTRAINT "founding_organizers_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

