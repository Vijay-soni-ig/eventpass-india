-- Optional zone label on stalls (map colouring and bulk pricing).
ALTER TABLE "stalls" ADD COLUMN "zone" VARCHAR(60);
CREATE INDEX "stalls_exhibitionId_zone_idx" ON "stalls"("exhibitionId", "zone");
