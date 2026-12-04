-- Organizer holds: a stall kept for one named participation, optionally until a date.
ALTER TABLE "stalls" ADD COLUMN "heldForId" TEXT;
ALTER TABLE "stalls" ADD COLUMN "heldUntil" TIMESTAMP(3);
ALTER TABLE "stalls" ADD COLUMN "holdNote" VARCHAR(200);
ALTER TABLE "stalls" ADD CONSTRAINT "stalls_heldForId_fkey" FOREIGN KEY ("heldForId") REFERENCES "exhibition_exhibitors"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "stalls_heldForId_idx" ON "stalls"("heldForId");
