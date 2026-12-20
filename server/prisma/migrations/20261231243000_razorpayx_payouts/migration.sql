-- Sending payouts through RazorpayX: a "sent, waiting for the bank" status and the provider's transfer id.
ALTER TYPE "PayoutStatus" ADD VALUE 'PROCESSING';
ALTER TABLE "organizer_payouts" ADD COLUMN "rail" VARCHAR(20) NOT NULL DEFAULT 'MANUAL';
ALTER TABLE "organizer_payouts" ADD COLUMN "providerPayoutId" VARCHAR(100);
CREATE UNIQUE INDEX "organizer_payouts_providerPayoutId_key" ON "organizer_payouts"("providerPayoutId");
