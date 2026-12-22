-- AlterTable
ALTER TABLE "exhibitor_businesses" ADD COLUMN "directoryListed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "directoryTagline" VARCHAR(160),
ADD COLUMN "directoryCity" VARCHAR(120);

-- CreateIndex
CREATE INDEX "exhibitor_businesses_directoryListed_idx" ON "exhibitor_businesses"("directoryListed");
