-- Managed payments: the platform collects for an organizer, keeps a ledger of what it owes, and pays out.
CREATE TYPE "PaymentCollectionMode" AS ENUM ('OWN_GATEWAY', 'PLATFORM_MANAGED');
CREATE TYPE "LedgerEntryType" AS ENUM ('SALE', 'REFUND', 'PAYOUT', 'PAYOUT_REVERSAL', 'ADJUSTMENT');
CREATE TYPE "PayoutStatus" AS ENUM ('REQUESTED', 'PAID', 'REJECTED', 'CANCELLED');

ALTER TABLE "organizers" ADD COLUMN "paymentCollectionMode" "PaymentCollectionMode" NOT NULL DEFAULT 'OWN_GATEWAY';

ALTER TABLE "platform_settings"
  ADD COLUMN "managedPaymentsEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "payoutHoldDays" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "minimumPayoutAmount" DECIMAL(12,2) NOT NULL DEFAULT 500;

ALTER TABLE "payments" ADD COLUMN "collectedForOrganizerId" TEXT;
CREATE INDEX "payments_collectedForOrganizerId_idx" ON "payments"("collectedForOrganizerId");
ALTER TABLE "payments" ADD CONSTRAINT "payments_collectedForOrganizerId_fkey"
  FOREIGN KEY ("collectedForOrganizerId") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "organizer_ledger_entries" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "type" "LedgerEntryType" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "availableAt" TIMESTAMP(3) NOT NULL,
  "paymentId" TEXT,
  "refundId" TEXT,
  "payoutId" TEXT,
  "eventId" TEXT,
  "note" VARCHAR(300),
  "idempotencyKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "organizer_ledger_entries_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "organizer_ledger_entries_idempotencyKey_key" ON "organizer_ledger_entries"("idempotencyKey");
CREATE INDEX "organizer_ledger_entries_organizerId_availableAt_idx" ON "organizer_ledger_entries"("organizerId", "availableAt");
CREATE INDEX "organizer_ledger_entries_paymentId_idx" ON "organizer_ledger_entries"("paymentId");
ALTER TABLE "organizer_ledger_entries" ADD CONSTRAINT "organizer_ledger_entries_organizerId_fkey"
  FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "organizer_payouts" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'INR',
  "status" "PayoutStatus" NOT NULL DEFAULT 'REQUESTED',
  "destination" JSONB NOT NULL,
  "accountNumberEncrypted" TEXT NOT NULL,
  "requestedByUserId" TEXT,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedByUserId" TEXT,
  "processedAt" TIMESTAMP(3),
  "bankReference" VARCHAR(100),
  "rejectionReason" VARCHAR(300),
  CONSTRAINT "organizer_payouts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "organizer_payouts_organizerId_status_idx" ON "organizer_payouts"("organizerId", "status");
CREATE INDEX "organizer_payouts_status_requestedAt_idx" ON "organizer_payouts"("status", "requestedAt");
ALTER TABLE "organizer_payouts" ADD CONSTRAINT "organizer_payouts_organizerId_fkey"
  FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "organizer_payout_accounts" (
  "id" TEXT NOT NULL,
  "organizerId" TEXT NOT NULL,
  "accountHolderName" VARCHAR(120) NOT NULL,
  "accountNumberEncrypted" TEXT NOT NULL,
  "accountNumberLast4" VARCHAR(4) NOT NULL,
  "ifsc" VARCHAR(11) NOT NULL,
  "bankName" VARCHAR(100),
  "updatedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "organizer_payout_accounts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "organizer_payout_accounts_organizerId_key" ON "organizer_payout_accounts"("organizerId");
ALTER TABLE "organizer_payout_accounts" ADD CONSTRAINT "organizer_payout_accounts_organizerId_fkey"
  FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
