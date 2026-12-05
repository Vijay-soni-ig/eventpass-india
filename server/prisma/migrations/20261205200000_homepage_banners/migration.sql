-- Homepage slider banners: organizer requests, platform approval.
CREATE TYPE "HomepageBannerStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'WITHDRAWN');

CREATE TABLE "homepage_banners" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "imageUrl" TEXT NOT NULL,
  "altText" VARCHAR(200),
  "status" "HomepageBannerStatus" NOT NULL DEFAULT 'PENDING',
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "requestNote" VARCHAR(500),
  "reviewNote" VARCHAR(500),
  "requestedById" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "homepage_banners_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "homepage_banners_window_check" CHECK ("endsAt" > "startsAt")
);

CREATE INDEX "homepage_banners_status_startsAt_endsAt_idx" ON "homepage_banners"("status", "startsAt", "endsAt");
CREATE INDEX "homepage_banners_organizerId_status_idx" ON "homepage_banners"("organizerId", "status");
CREATE INDEX "homepage_banners_eventId_idx" ON "homepage_banners"("eventId");

ALTER TABLE "homepage_banners" ADD CONSTRAINT "homepage_banners_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "homepage_banners" ADD CONSTRAINT "homepage_banners_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
