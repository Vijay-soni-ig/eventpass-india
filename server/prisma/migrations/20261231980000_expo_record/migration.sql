-- AlterTable
ALTER TABLE "exhibitor_businesses" ADD COLUMN     "brochureUrl" TEXT;

-- CreateTable
CREATE TABLE "expo_record_stalls" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "exhibitorBusinessId" TEXT NOT NULL,
    "note" VARCHAR(1000),
    "removedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expo_record_stalls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expo_record_photos" (
    "id" TEXT NOT NULL,
    "stallId" TEXT NOT NULL,
    "fileRef" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expo_record_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expo_record_stalls_userId_eventId_exhibitorBusinessId_key" ON "expo_record_stalls"("userId", "eventId", "exhibitorBusinessId");

-- CreateIndex
CREATE INDEX "expo_record_photos_stallId_createdAt_idx" ON "expo_record_photos"("stallId", "createdAt");

-- AddForeignKey
ALTER TABLE "expo_record_stalls" ADD CONSTRAINT "expo_record_stalls_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_record_stalls" ADD CONSTRAINT "expo_record_stalls_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_record_stalls" ADD CONSTRAINT "expo_record_stalls_exhibitorBusinessId_fkey" FOREIGN KEY ("exhibitorBusinessId") REFERENCES "exhibitor_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expo_record_photos" ADD CONSTRAINT "expo_record_photos_stallId_fkey" FOREIGN KEY ("stallId") REFERENCES "expo_record_stalls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

