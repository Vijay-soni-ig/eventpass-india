-- Stall waitlist: approved exhibitors queue for a stall that is reserved or held for someone else.
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'STALL_WAITLIST_OFFER';

CREATE TYPE "StallWaitlistStatus" AS ENUM ('waiting', 'offered', 'fulfilled', 'cancelled', 'expired');

CREATE TABLE "stall_waitlist_entries" (
  "id" TEXT NOT NULL,
  "stallId" TEXT NOT NULL,
  "participationId" TEXT NOT NULL,
  "status" "StallWaitlistStatus" NOT NULL DEFAULT 'waiting',
  "offeredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "stall_waitlist_entries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stall_waitlist_entries_stallId_participationId_key" ON "stall_waitlist_entries"("stallId", "participationId");
CREATE INDEX "stall_waitlist_entries_stallId_status_createdAt_idx" ON "stall_waitlist_entries"("stallId", "status", "createdAt");
CREATE INDEX "stall_waitlist_entries_participationId_status_idx" ON "stall_waitlist_entries"("participationId", "status");

ALTER TABLE "stall_waitlist_entries" ADD CONSTRAINT "stall_waitlist_entries_stallId_fkey" FOREIGN KEY ("stallId") REFERENCES "stalls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stall_waitlist_entries" ADD CONSTRAINT "stall_waitlist_entries_participationId_fkey" FOREIGN KEY ("participationId") REFERENCES "exhibition_exhibitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
