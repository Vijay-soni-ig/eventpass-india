-- AlterTable: organizers can opt in to approving KYC-verified exhibitors automatically. Off for every existing exhibition.
ALTER TABLE "exhibitions" ADD COLUMN "autoApproveVerifiedExhibitors" BOOLEAN NOT NULL DEFAULT false;
