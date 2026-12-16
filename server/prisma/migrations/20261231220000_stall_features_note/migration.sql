-- AlterTable
ALTER TABLE "stalls" ADD COLUMN     "features" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "note" VARCHAR(200);
