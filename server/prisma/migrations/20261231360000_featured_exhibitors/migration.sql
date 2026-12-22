-- A Featured listing is now for either an event or an exhibitor business.
ALTER TABLE "featured_listings" ALTER COLUMN "organizerId" DROP NOT NULL;
ALTER TABLE "featured_listings" ALTER COLUMN "eventId" DROP NOT NULL;
ALTER TABLE "featured_listings" ADD COLUMN "exhibitorBusinessId" TEXT;

CREATE INDEX "featured_listings_exhibitorBusinessId_status_idx" ON "featured_listings"("exhibitorBusinessId", "status");

ALTER TABLE "featured_listings" ADD CONSTRAINT "featured_listings_exhibitorBusinessId_fkey" FOREIGN KEY ("exhibitorBusinessId") REFERENCES "exhibitor_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Exactly one target: an event (with its organizer) or an exhibitor business.
ALTER TABLE "featured_listings" ADD CONSTRAINT "featured_listings_one_target_check" CHECK (
  ("eventId" IS NOT NULL AND "organizerId" IS NOT NULL AND "exhibitorBusinessId" IS NULL)
  OR ("eventId" IS NULL AND "organizerId" IS NULL AND "exhibitorBusinessId" IS NOT NULL)
);
