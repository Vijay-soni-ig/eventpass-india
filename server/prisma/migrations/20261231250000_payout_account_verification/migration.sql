ALTER TABLE "organizer_payout_accounts" ADD COLUMN "verifiedAt" TIMESTAMP(3);
ALTER TABLE "organizer_payout_accounts" ADD COLUMN "verifiedByUserId" TEXT;
