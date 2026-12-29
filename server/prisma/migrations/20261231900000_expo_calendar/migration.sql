-- CreateEnum
CREATE TYPE "ExpoListingStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- AlterEnum
ALTER TYPE "SupportTicketKind" ADD VALUE 'expo_claim';

-- CreateTable
CREATE TABLE "expo_listings" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "venue" VARCHAR(200),
    "city" VARCHAR(80) NOT NULL,
    "state" VARCHAR(80),
    "organizerName" VARCHAR(160),
    "summary" VARCHAR(600),
    "officialUrl" VARCHAR(500) NOT NULL,
    "sourceUrl" VARCHAR(500) NOT NULL,
    "checkedAt" DATE NOT NULL,
    "status" "ExpoListingStatus" NOT NULL DEFAULT 'DRAFT',
    "categoryId" TEXT,
    "eventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expo_listings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expo_listings_slug_key" ON "expo_listings"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "expo_listings_eventId_key" ON "expo_listings"("eventId");

-- CreateIndex
CREATE INDEX "expo_listings_status_endDate_idx" ON "expo_listings"("status", "endDate");

-- CreateIndex
CREATE INDEX "expo_listings_categoryId_idx" ON "expo_listings"("categoryId");

-- AddForeignKey
ALTER TABLE "expo_listings" ADD CONSTRAINT "expo_listings_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "event_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_listings" ADD CONSTRAINT "expo_listings_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

