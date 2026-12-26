-- How an exhibitor wants their stall to look in the 3D hall: one design for each booking, for all its stalls.
-- "design" is what they last sent; "approvedDesign" is what visitors see, and stays while a newer one waits for review.
-- Removing a design empties both and keeps the row, so a version number is never used twice.
CREATE TYPE "BoothDesignStatus" AS ENUM ('pending', 'approved', 'changes_requested');

CREATE TABLE "booth_designs" (
    "participationId" TEXT NOT NULL,
    "design" JSONB,
    "status" "BoothDesignStatus" NOT NULL DEFAULT 'pending',
    "version" INTEGER NOT NULL DEFAULT 1,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewNote" VARCHAR(500),
    "reviewedAt" TIMESTAMP(3),
    "approvedDesign" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booth_designs_pkey" PRIMARY KEY ("participationId")
);

ALTER TABLE "booth_designs" ADD CONSTRAINT "booth_designs_participationId_fkey" FOREIGN KEY ("participationId") REFERENCES "exhibition_exhibitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The notices about it, for the organizer and for the exhibitor.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'BOOTH_DESIGN_SUBMITTED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'BOOTH_DESIGN_APPROVED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'BOOTH_DESIGN_CHANGES_REQUESTED';
