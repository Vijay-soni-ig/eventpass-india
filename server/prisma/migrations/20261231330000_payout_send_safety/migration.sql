-- The RazorpayX fund account a payout is sent to, so "Send again" repeats exactly the same transfer request.
ALTER TABLE "organizer_payouts" ADD COLUMN "providerFundAccountId" VARCHAR(100);
-- When an admin took the full bank details to pay this request by hand; from then on the organizer cannot cancel it.
ALTER TABLE "organizer_payouts" ADD COLUMN "bankDetailsSharedAt" TIMESTAMP(3);
