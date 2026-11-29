-- Business registration (CIN / LLPIN / Shop Act) KYC document type and number.
ALTER TYPE "DocumentCategory" ADD VALUE IF NOT EXISTS 'business_registration';
ALTER TABLE "exhibitor_businesses" ADD COLUMN "registrationNumber" TEXT;
