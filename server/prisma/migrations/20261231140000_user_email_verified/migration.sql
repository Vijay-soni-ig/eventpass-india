-- AlterTable
ALTER TABLE "users" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

-- Google sign-in only works for addresses Google has verified.
UPDATE "users" SET "emailVerifiedAt" = "createdAt" WHERE "googleSubject" IS NOT NULL;
