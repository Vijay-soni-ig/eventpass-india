-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'EVENT_REVIEW_APPROVED';
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_REVIEW_REJECTED';

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "reviewApprovedAt" TIMESTAMP(3),
ADD COLUMN     "reviewApprovedById" TEXT,
ADD COLUMN     "reviewRejectedAt" TIMESTAMP(3),
ADD COLUMN     "reviewRejectionReason" TEXT,
ADD COLUMN     "reviewRequestedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "organizers" ADD COLUMN     "eventReviewTrustedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "platform_settings" ADD COLUMN     "requireEventReview" BOOLEAN NOT NULL DEFAULT false;


-- Organizers who already have a published event are trusted, so turning the review on later only affects new ones.
UPDATE "organizers" SET "eventReviewTrustedAt" = NOW()
WHERE EXISTS (SELECT 1 FROM "events" e WHERE e."organizerId" = "organizers"."id" AND e."status" IN ('PUBLISHED', 'COMPLETED', 'PAUSED'));
