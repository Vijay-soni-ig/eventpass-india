-- CreateEnum
CREATE TYPE "ExpoPassStampMethod" AS ENUM ('VISITOR_SCAN', 'STALL_SCAN');

-- AlterTable
ALTER TABLE "platform_settings" ADD COLUMN     "expoPassEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "expo_passes" (
    "eventId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "stampsNeeded" INTEGER NOT NULL DEFAULT 5,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expo_passes_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "expo_pass_holders" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "inviteCode" TEXT NOT NULL,
    "invitedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expo_pass_holders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expo_pass_signs" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "exhibitorBusinessId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expo_pass_signs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expo_pass_stamps" (
    "id" TEXT NOT NULL,
    "holderId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "exhibitorBusinessId" TEXT NOT NULL,
    "method" "ExpoPassStampMethod" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expo_pass_stamps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expo_pass_offers" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "exhibitorBusinessId" TEXT NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "details" VARCHAR(200),
    "quantity" INTEGER,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stoppedAt" TIMESTAMP(3),

    CONSTRAINT "expo_pass_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expo_pass_redemptions" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "redeemedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expo_pass_redemptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expo_pass_holders_inviteCode_key" ON "expo_pass_holders"("inviteCode");

-- CreateIndex
CREATE INDEX "expo_pass_holders_eventId_invitedById_idx" ON "expo_pass_holders"("eventId", "invitedById");

-- CreateIndex
CREATE INDEX "expo_pass_holders_userId_idx" ON "expo_pass_holders"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "expo_pass_holders_eventId_userId_key" ON "expo_pass_holders"("eventId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "expo_pass_signs_token_key" ON "expo_pass_signs"("token");

-- CreateIndex
CREATE UNIQUE INDEX "expo_pass_signs_eventId_exhibitorBusinessId_key" ON "expo_pass_signs"("eventId", "exhibitorBusinessId");

-- CreateIndex
CREATE INDEX "expo_pass_stamps_eventId_exhibitorBusinessId_idx" ON "expo_pass_stamps"("eventId", "exhibitorBusinessId");

-- CreateIndex
CREATE UNIQUE INDEX "expo_pass_stamps_holderId_exhibitorBusinessId_key" ON "expo_pass_stamps"("holderId", "exhibitorBusinessId");

-- CreateIndex
CREATE INDEX "expo_pass_offers_eventId_exhibitorBusinessId_idx" ON "expo_pass_offers"("eventId", "exhibitorBusinessId");

-- CreateIndex
CREATE INDEX "expo_pass_redemptions_userId_idx" ON "expo_pass_redemptions"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "expo_pass_redemptions_offerId_userId_key" ON "expo_pass_redemptions"("offerId", "userId");

-- AddForeignKey
ALTER TABLE "expo_passes" ADD CONSTRAINT "expo_passes_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_holders" ADD CONSTRAINT "expo_pass_holders_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "expo_passes"("eventId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_holders" ADD CONSTRAINT "expo_pass_holders_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_holders" ADD CONSTRAINT "expo_pass_holders_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_signs" ADD CONSTRAINT "expo_pass_signs_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "expo_passes"("eventId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_signs" ADD CONSTRAINT "expo_pass_signs_exhibitorBusinessId_fkey" FOREIGN KEY ("exhibitorBusinessId") REFERENCES "exhibitor_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_stamps" ADD CONSTRAINT "expo_pass_stamps_holderId_fkey" FOREIGN KEY ("holderId") REFERENCES "expo_pass_holders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_stamps" ADD CONSTRAINT "expo_pass_stamps_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "expo_passes"("eventId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_stamps" ADD CONSTRAINT "expo_pass_stamps_exhibitorBusinessId_fkey" FOREIGN KEY ("exhibitorBusinessId") REFERENCES "exhibitor_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_offers" ADD CONSTRAINT "expo_pass_offers_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "expo_passes"("eventId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_offers" ADD CONSTRAINT "expo_pass_offers_exhibitorBusinessId_fkey" FOREIGN KEY ("exhibitorBusinessId") REFERENCES "exhibitor_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_redemptions" ADD CONSTRAINT "expo_pass_redemptions_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "expo_pass_offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_pass_redemptions" ADD CONSTRAINT "expo_pass_redemptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

