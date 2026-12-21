-- CreateEnum
CREATE TYPE "FeaturedListingStatus" AS ENUM ('AWAITING_PAYMENT', 'ACTIVE', 'EXPIRED', 'REFUNDED');

-- CreateTable
CREATE TABLE "featured_listings" (
    "id" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "status" "FeaturedListingStatus" NOT NULL DEFAULT 'AWAITING_PAYMENT',
    "days" INTEGER NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "payBy" TIMESTAMP(3),
    "payerUserId" TEXT,
    "paymentId" TEXT,
    "paidAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "featured_listings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "featured_listings_paymentId_key" ON "featured_listings"("paymentId");
CREATE INDEX "featured_listings_status_startsAt_endsAt_idx" ON "featured_listings"("status", "startsAt", "endsAt");
CREATE INDEX "featured_listings_eventId_status_idx" ON "featured_listings"("eventId", "status");
CREATE INDEX "featured_listings_organizerId_status_idx" ON "featured_listings"("organizerId", "status");

-- AddForeignKey
ALTER TABLE "featured_listings" ADD CONSTRAINT "featured_listings_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "featured_listings" ADD CONSTRAINT "featured_listings_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "featured_listings" ADD CONSTRAINT "featured_listings_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;
