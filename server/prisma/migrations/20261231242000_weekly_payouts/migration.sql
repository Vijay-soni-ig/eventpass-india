-- Weekly payouts: an organizer opt-in, and a flag on payouts the weekly run created.
ALTER TABLE "organizers" ADD COLUMN "autoPayoutEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "organizer_payouts" ADD COLUMN "automatic" BOOLEAN NOT NULL DEFAULT false;
