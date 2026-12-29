-- CreateEnum
CREATE TYPE "SaleLineKind" AS ENUM ('TICKETS', 'STALLS');

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "entry_code_hours" INTEGER,
ADD COLUMN     "stall_booking_opens_at" TIMESTAMP(3),
ADD COLUMN     "ticket_line_enabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "sale_line_places" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "kind" "SaleLineKind" NOT NULL,
    "holderKey" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sortKey" BIGINT NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "admittedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_line_places_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sale_line_places_eventId_kind_admittedAt_sortKey_idx" ON "sale_line_places"("eventId", "kind", "admittedAt", "sortKey");

-- CreateIndex
CREATE INDEX "sale_line_places_userId_idx" ON "sale_line_places"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "sale_line_places_eventId_kind_holderKey_key" ON "sale_line_places"("eventId", "kind", "holderKey");

-- AddForeignKey
ALTER TABLE "sale_line_places" ADD CONSTRAINT "sale_line_places_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_line_places" ADD CONSTRAINT "sale_line_places_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

