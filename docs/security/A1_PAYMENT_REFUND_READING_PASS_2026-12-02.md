# A1 / #926: payment webhook and refund state-transition reading pass (2026-12-02)

Scope: `server/src/routes/paymentWebhooks.ts` and `server/src/lib/refundService.ts` on `main`. Method: code reading only. Nothing was run against Razorpay or a hosted environment. Uploads were not re-read in this pass.

## What the code does (verified by reading)

| Control | Where | Result |
|---|---|---|
| Signature verified on the raw body before parsing | `paymentWebhooks.ts` (`verifyWebhookSignature`, route mounted with `express.raw`) | PASS (read) |
| Unknown provider path rejected | route start | PASS (read) |
| Captured amount and currency checked against the local Payment before the event is recorded | "Payment amount mismatch" / "currency mismatch" | PASS (read) |
| Provider payment id must match the stored one | "Payment identity mismatch" | PASS (read) |
| Refund webhooks validated against the local refund ledger (provider, payment, order, amount, refund id) before being recorded | refund branch | PASS (read) |
| Duplicate events: ledger insert with identity conflict returning 409; duplicates re-run the idempotent transition so a crash between ledger write and state change recovers | `recordWebhookEvent`, `applyPaymentOutcome` | PASS (read) |
| Unmapped financial outcome returns 503 so the provider retries | line ~187 | PASS (read) |
| Late capture (expired reservation, cancelled stall booking) produces exactly one compensation refund | `ensureLatePaymentCompensation`, key `late-payment-compensation:<id>` | PASS (read) |
| Refund request: payment row `FOR UPDATE`, idempotency key per payment, totals of open refunds counted | `requestRefund` | PASS (read) |
| Refund finalize success and failure: payment row locked, only REQUESTED or PROCESSING can transition, stall row locked before inventory release | `finalizeRefundSuccess`, `finalizeRefundFailure` | PASS (read) |

Automated tests that cover these paths already exist (a1PaymentWebhookSignature, phase26_4WebhookVerification, paymentWebhookFinancialMismatch, refundCore, refundIdempotencyConcurrency, refundSecurity). Their results are in CI, not re-run for this note.

## Observations (none blocking)

1. Silent skip: when a late captured payment has no resolvable `requestedByUserId`, the compensation refund is skipped without a log or alert (`paymentWebhooks.ts`, both the inline branch and `ensureLatePaymentCompensation`). A captured payment would then stay unrefunded and unnoticed. Suggested follow-up (P2): log an error and surface it in payment reconciliation.
2. A webhook for an event type with no recognised outcome is recorded and acknowledged with 200. This is intended, but it means new Razorpay event types are silently ignored; review the event list when live keys exist.
3. The "refund event with no local refund" case returns 200 with `reconciled: false`. It relies on reconciliation to find provider-side refunds with no local row; confirm `paymentReconciliation` reports that case when staging exists.

## Not covered

Real Razorpay behaviour (event ordering, retries, signature header format in live mode), hosted rate-limit topology, storage/IAM, uploads, deployed security acceptance. These stay open under #926 and need staging and keys.
