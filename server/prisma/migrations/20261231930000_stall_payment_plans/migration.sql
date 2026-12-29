-- CreateEnum
CREATE TYPE "StallPlanMissedRule" AS ENUM ('KEEP', 'RELEASE_KEEP_DEPOSIT', 'RELEASE_REFUND_ALL');

-- CreateEnum
CREATE TYPE "StallScheduleStatus" AS ENUM ('PENDING', 'ACTIVE', 'COMPLETED', 'RELEASED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StallInstalmentStatus" AS ENUM ('DUE', 'PAID', 'REFUNDED', 'CANCELLED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'STALL_INSTALMENT_REMINDER';
ALTER TYPE "NotificationType" ADD VALUE 'STALL_INSTALMENT_PAID';
ALTER TYPE "NotificationType" ADD VALUE 'STALL_PLAN_RELEASED';
ALTER TYPE "NotificationType" ADD VALUE 'ORGANIZER_STALL_PLAN_MISSED';
ALTER TYPE "NotificationType" ADD VALUE 'ORGANIZER_STALL_PLAN_RELEASED';

-- AlterTable
ALTER TABLE "stall_bookings" ADD COLUMN     "instalmentId" TEXT;

-- AlterTable
ALTER TABLE "platform_settings" ADD COLUMN     "stallPaymentPlansEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "stall_payment_plans" (
    "exhibitionId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "depositPercent" INTEGER NOT NULL,
    "instalments" JSONB NOT NULL,
    "missedRule" "StallPlanMissedRule" NOT NULL DEFAULT 'KEEP',
    "graceDays" INTEGER NOT NULL DEFAULT 3,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stall_payment_plans_pkey" PRIMARY KEY ("exhibitionId")
);

-- CreateTable
CREATE TABLE "stall_payment_schedules" (
    "id" TEXT NOT NULL,
    "participationId" TEXT NOT NULL,
    "stallId" TEXT NOT NULL,
    "totalAmount" DECIMAL(10,2) NOT NULL,
    "missedRule" "StallPlanMissedRule" NOT NULL,
    "graceDays" INTEGER NOT NULL,
    "status" "StallScheduleStatus" NOT NULL DEFAULT 'PENDING',
    "releasedAt" TIMESTAMP(3),
    "refundsSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stall_payment_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stall_instalments" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "dueOn" DATE NOT NULL,
    "status" "StallInstalmentStatus" NOT NULL DEFAULT 'DUE',
    "paidAt" TIMESTAMP(3),
    "paidPaymentId" TEXT,
    "missedNoticeAt" TIMESTAMP(3),

    CONSTRAINT "stall_instalments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stall_payment_schedules_participationId_status_idx" ON "stall_payment_schedules"("participationId", "status");

-- CreateIndex
CREATE INDEX "stall_payment_schedules_stallId_idx" ON "stall_payment_schedules"("stallId");

-- CreateIndex
CREATE INDEX "stall_payment_schedules_status_idx" ON "stall_payment_schedules"("status");

-- CreateIndex
CREATE UNIQUE INDEX "stall_instalments_paidPaymentId_key" ON "stall_instalments"("paidPaymentId");

-- CreateIndex
CREATE INDEX "stall_instalments_status_dueOn_idx" ON "stall_instalments"("status", "dueOn");

-- CreateIndex
CREATE UNIQUE INDEX "stall_instalments_scheduleId_number_key" ON "stall_instalments"("scheduleId", "number");

-- CreateIndex
CREATE INDEX "stall_bookings_instalmentId_idx" ON "stall_bookings"("instalmentId");

-- AddForeignKey
ALTER TABLE "stall_bookings" ADD CONSTRAINT "stall_bookings_instalmentId_fkey" FOREIGN KEY ("instalmentId") REFERENCES "stall_instalments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stall_payment_plans" ADD CONSTRAINT "stall_payment_plans_exhibitionId_fkey" FOREIGN KEY ("exhibitionId") REFERENCES "exhibitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stall_payment_schedules" ADD CONSTRAINT "stall_payment_schedules_participationId_fkey" FOREIGN KEY ("participationId") REFERENCES "exhibition_exhibitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stall_payment_schedules" ADD CONSTRAINT "stall_payment_schedules_stallId_fkey" FOREIGN KEY ("stallId") REFERENCES "stalls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stall_instalments" ADD CONSTRAINT "stall_instalments_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "stall_payment_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

