-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'EXHIBITOR_JOINS_EVENT';

-- CreateTable
CREATE TABLE "exhibitor_follows" (
    "id" TEXT NOT NULL,
    "exhibitorBusinessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exhibitor_follows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "exhibitor_follows_userId_idx" ON "exhibitor_follows"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "exhibitor_follows_exhibitorBusinessId_userId_key" ON "exhibitor_follows"("exhibitorBusinessId", "userId");

-- AddForeignKey
ALTER TABLE "exhibitor_follows" ADD CONSTRAINT "exhibitor_follows_exhibitorBusinessId_fkey" FOREIGN KEY ("exhibitorBusinessId") REFERENCES "exhibitor_businesses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exhibitor_follows" ADD CONSTRAINT "exhibitor_follows_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
