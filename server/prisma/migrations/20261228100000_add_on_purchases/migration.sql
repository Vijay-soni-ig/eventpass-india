-- CreateEnum
CREATE TYPE "AddOnKind" AS ENUM ('ATTENDEES', 'STALLS', 'SEAT', 'ANNUAL_EVENT');

-- CreateTable
CREATE TABLE "add_on_purchases" (
    "id" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "kind" "AddOnKind" NOT NULL,
    "eventId" TEXT,
    "planCode" TEXT NOT NULL,
    "packs" INTEGER NOT NULL,
    "quantityAdded" INTEGER NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "purchasedByUserId" TEXT NOT NULL,
    "paymentId" TEXT,
    "status" "PlanPurchaseStatus" NOT NULL DEFAULT 'pending',
    "validUntil" TIMESTAMP(3),
    "creditedToPlanPurchaseId" TEXT,
    "paidAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "add_on_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "add_on_purchases_paymentId_key" ON "add_on_purchases"("paymentId");

-- CreateIndex
CREATE INDEX "add_on_purchases_organizerId_status_idx" ON "add_on_purchases"("organizerId", "status");

-- CreateIndex
CREATE INDEX "add_on_purchases_eventId_kind_status_idx" ON "add_on_purchases"("eventId", "kind", "status");

-- AddForeignKey
ALTER TABLE "add_on_purchases" ADD CONSTRAINT "add_on_purchases_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "add_on_purchases" ADD CONSTRAINT "add_on_purchases_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "add_on_purchases" ADD CONSTRAINT "add_on_purchases_purchasedByUserId_fkey" FOREIGN KEY ("purchasedByUserId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "add_on_purchases" ADD CONSTRAINT "add_on_purchases_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

