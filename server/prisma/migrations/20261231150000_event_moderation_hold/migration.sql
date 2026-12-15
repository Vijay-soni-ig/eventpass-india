-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_HELD_BY_ADMIN';
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_HOLD_RELEASED';

-- AlterTable
ALTER TABLE "events" ADD COLUMN "moderationHeldAt" TIMESTAMP(3),
ADD COLUMN "moderationReason" TEXT,
ADD COLUMN "moderationHeldById" TEXT,
ADD COLUMN "moderationPriorStatus" "EventStatus";
