# Managed payments: ExhibitTix collects, then pays the organizer

Status: built (2026-12-20), switched off by default. Sections 1 to 9 are the plan; section 10 is how to run it. Owner decision: small organizers have no Razorpay account, so ExhibitTix must be able to collect the money and pay it out later. Legal, GST and tax reporting are not part of this plan.

## 1. What the organizer sees

Settings > Payments offers three ways to get paid. The organizer picks one:

| Option | Who holds the money | Exists today |
|---|---|---|
| My own Razorpay account | The organizer's Razorpay | Yes |
| Direct UPI to me | Nobody; the buyer pays the organizer | Yes |
| **ExhibitTix collects and pays me** | ExhibitTix, until payout | **New** |

With the new option an organizer can sell paid tickets and stalls straight away. They add their bank account when they want their first payout.

## 2. How the money moves

1. A buyer pays. The payment opens on the **platform's** Razorpay account (`Payment.paymentAccountId` is null, which the code already treats as "the platform's account").
2. The pricing engine already splits each payment: `organizerAmount` (the organizer's share) and `platformRevenueAmount` (our commission). Nothing in it changes.
3. When the payment becomes `paid`, one **ledger entry** credits the organizer `organizerAmount`. It is *pending* until its release date.
4. **Release date** = the event's end date + a hold period (default 3 days, set by the platform admin). The hold protects buyers: if an event is cancelled or refunded before it happens, the money is still here.
5. Once released, the amount is *available*. The organizer can request a payout of any amount up to their available balance, above a minimum (default ₹500).
6. The platform admin sees the request, pays it from the company bank account, and records the bank reference (UTR). The ledger records the payout. The organizer is notified.
7. Refunds: a refund of a platform-collected payment debits the organizer's ledger by the organizer's share of the refund. If the money has already been paid out, the balance goes negative and the next sales settle it.

Money is only ever described by the ledger. The organizer's balance is never a stored number that can drift; it is the sum of ledger entries.

## 3. Data model

New tables (all amounts `Decimal(12,2)`, INR):

- **`organizer_ledger_entries`** (append-only). Columns: `id`, `organizerId`, `type` (`SALE`, `REFUND`, `PAYOUT`, `PAYOUT_REVERSAL`, `ADJUSTMENT`), `amount` (signed), `availableAt`, `paymentId?`, `refundId?`, `payoutId?`, `eventId?`, `note?`, `idempotencyKey` (unique), `createdAt`. Rows are never updated or deleted.
- **`organizer_payouts`**. Columns: `id`, `organizerId`, `amount`, `status` (`REQUESTED`, `PAID`, `REJECTED`, `CANCELLED`), `destination` (JSON snapshot of the bank account at request time, masked), `requestedByUserId`, `requestedAt`, `processedByUserId?`, `processedAt?`, `bankReference?`, `rejectionReason?`.
- **`organizer_payout_accounts`**. One per organizer: account holder name, bank account number (encrypted with the existing `encryptSecret`), IFSC, bank name, optional UPI id, `status`, timestamps. The full number is never returned by any API, only the last four digits.
- **`Organizer.paymentCollectionMode`**: `PLATFORM_MANAGED` (default for new organizers since 29 December 2026) or `OWN_GATEWAY`. It only takes effect while the master switch is on. Connecting an own Razorpay account sets `OWN_GATEWAY`.
- **`PlatformSettings`**: `managedPaymentsEnabled` (master switch, default off), `payoutHoldDays` (default 3), `minimumPayoutAmount` (default 500).

Balances are derived:
- *available* = sum of entries with `availableAt <= now`
- *pending* = sum of entries with `availableAt > now`
- *paid out* = sum of payout entries (shown as a positive total)

A payout request writes a negative `PAYOUT` entry at once, so the same money cannot be requested twice. A rejection or cancellation writes a `PAYOUT_REVERSAL`.

## 4. Rules that keep it correct

- **Only platform-collected payments post to the ledger.** Payments on an organizer's own gateway never do.
- **Idempotent.** One `SALE` entry per payment and one `REFUND` entry per refund, enforced by a unique key. Replayed webhooks cannot double-credit.
- **Posted in the same transaction** as the payment's state change (`applyPaymentOutcome`) and the refund finalizer, so a payment is never `paid` without its credit.
- **Payout requests lock the organizer row**, re-read the available balance, and write the debit in one transaction. Two quick clicks cannot over-draw.
- **Mode changes affect new payments only.** A payment keeps the account it was opened on; its refund goes back through that same account.
- **Selling needs no bank details.** Paying out does.
- **Master switch off = today's behaviour.** Nothing changes for anyone until `managedPaymentsEnabled` is turned on.
- **Authorization.** Organizers need `payment:manage` to set the mode, bank account or request a payout, and `payment:view` to see balances. Only platform admins can mark payouts paid or rejected.

## 5. Screens

**Organizer**
- Settings > Payments: the three options as cards, with the bank-account form for the managed one.
- Payments > **Payouts** tab: balance cards (Available, Pending release with the date, Paid out), "Request payout", payout history with status and bank reference, and a ledger statement with CSV download.

**Platform admin**
- **Payouts** queue: requests oldest first, with the organizer, amount and masked bank details, plus "Mark paid" (asks for the bank reference) and "Reject" (asks for a reason). CSV export of the queue for a bank bulk upload.
- **Balances** overview: what ExhibitTix owes each organizer, and in total (pending, available), so finance can check it against the bank.
- Settings: master switch, hold days, minimum payout.

## 6. Payout "rails" (how the money actually leaves)

Phase 1 is **manual**: the admin pays by bank transfer and records the reference. It needs no outside account and works on day one.

The code keeps a small `PayoutRail` interface so an automatic rail can be added later without touching the ledger: RazorpayX Payouts (pay to bank or UPI from a RazorpayX account) or Razorpay Route (split at payment time, which needs each organizer to complete Razorpay's own verification). These are optional upgrades, not required for launch.

## 7. Build phases (each is its own PR)

1. **Ledger foundation.** Schema, ledger service, posting on `paid` and on refunds, balance queries, tests. No UI. Behind the master switch.
2. **Collection mode and bank account.** `paymentCollectionMode`, the checkout gate change, the three-option Settings card, bank-account form with encryption.
3. **Organizer Payouts tab.** Balances, request payout, history, statement CSV.
4. **Platform admin.** Payout queue, mark paid / reject, balances overview, settings, CSV export.
5. **Notifications and end-to-end.** Email and in-app message when a payout is requested, paid or rejected; a browser journey from sale to payout; documentation.

## 8. Decisions made (change any of these before phase 4 if you disagree)

- Hold period: 3 days after the event ends. Events with no end date use their start date.
- Minimum payout: ₹500.
- Payouts are requested by the organizer, not automatic. An automatic weekly payout can be added later on the same tables.
- A payout is for the whole requested amount, paid in one transfer.
- Commission and processing-fee rules stay exactly as the pricing engine computes them today.

## 9. Not in scope

GST/TDS invoices and reports, automatic bank payouts, organizer bank-account verification by penny-drop, and multi-currency.

## 10. Running it

**Before turning it on**
- The platform's own Razorpay keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) must be live. Managed sales are charged to that account, so the money lands in the company bank account, not the organizer's.
- Decide the hold (default 3 days after the event ends) and the smallest payout (default ₹500) in Platform > Payouts > Payout rules.
- Turn on "Collect payments for organizers and pay them after the event" on the same page. From then on every organizer on `PLATFORM_MANAGED` (all new ones) is collected for. Until then nothing changes for anyone.

**Each payout, as the platform admin** (Platform > Payouts)
1. Open "Payout requests". Each row shows the organizer, the amount and the masked account.
2. "Bank details" shows the full account number (this is written to the audit log), or use "Export waiting requests" for a CSV to upload to the bank.
3. Make the transfer from the company bank account.
4. "Mark as paid" and type the bank reference (UTR). The organizer is told by in-app message and email.
5. If something is wrong with the account, "Decline" with a reason. The money goes back to the organizer's balance and they are told why.

**Checking the books**
"What we owe organizers" on the same page is the total the platform owes: ready to pay out, held until events end, and requested. It should equal the part of the company bank balance that belongs to organizers. Every number comes from the ledger (`organizer_ledger_entries`), and each organizer can download their own statement.

**Rules worth knowing**
- An organizer cannot mark a payment ExhibitTix collects as paid (409 `COLLECTED_BY_EXHIBITTIX`). Only the verified gateway result adds to their balance.
- A refund takes the organizer's share back out of their balance. If the money was already paid out, the balance goes below zero and later sales settle it.
- Turning an organizer back to their own gateway only affects new sales. Money already owed stays owed and can still be paid out.
- A lost card dispute takes the organizer's share of the disputed amount out of their balance (ledger type ADJUSTMENT, note "Card dispute lost"), once per dispute and never more than their share after refunds. While a dispute is open or under review, the organizer's share of it is held back from their available balance (shown as a note on their Payouts page); a won dispute releases it, a lost one turns it into the debit.
- Payouts need a KYC-verified organizer (Platform > Organizers) and a bank account an admin has checked (Platform > Payouts > "Bank accounts to check": compare the name on the account with the organizer and PAN). Saving or changing the account clears the check. The weekly run skips unchecked accounts.
- Money is never payable before the payment has settled to our bank: a sale becomes available at the later of (event end + hold days) and (sale date + settlement days). Settlement days default to 3 (Razorpay T+2 plus a day of margin); set `PAYOUT_SETTLEMENT_DAYS` on the API to change it. Check the company bank balance still covers "What we owe organizers" before each payout.
- If an event is moved to a later date after tickets were sold, its money waits for the new date plus the hold, whatever date was first recorded in the ledger.
- Once an admin has shown the full account number or exported the request, the organizer can no longer cancel it (the bank transfer may already be made). The admin can still mark it paid or decline it.
- A waiting request is marked "Do not pay", left out of the bank export and refused by "Send with Razorpay" when the organizer is suspended or no longer verified, or when a refund or dispute has since taken part of the money. Decline it; the organizer can ask again for what is left.
- Refunds return the full amount to the buyer, but Razorpay keeps its processing fee (about 2.36%). The organizer bears that fee, also when the event is cancelled (decided 22 December 2026): it comes off their balance as its own statement line (ledger type REFUND_FEE), in proportion for a part refund. It uses the fee worked out at checkout, not Razorpay's exact invoice. The one exception is money that arrived after the booking had expired and is sent back automatically; ExhibitTix bears that fee.
- A cancelled event refunds every ticket, so what is left for it is only the refund fees, which make the balance negative until later sales cover them.

## 11. Weekly payouts

An organizer with ExhibitTix payments and a bank account can switch on "Pay me every week" (Settings). A job then asks for the whole available balance once a week, if it is at least the minimum and no request is already waiting. These payouts are marked `automatic` (shown as "Weekly" on the admin page); the admin still pays them like any other.

- Turn the job on with `AUTO_PAYOUTS_ENABLED=true` on the API process (checks every 6 hours; one automatic payout per organizer per 7 days, so running often is harmless).
- Platform admins can also press "Create weekly payouts now" on Platform > Payouts.
- A declined weekly payout is not retried for a week.

## 12. Sending payouts through RazorpayX

Instead of paying each request from the bank by hand, the admin can press "Send with Razorpay" on Platform > Payouts. The manual way ("Mark as paid") stays available.

- Needs a RazorpayX account with money in it, and on the API server: `RAZORPAYX_ACCOUNT_NUMBER` (the RazorpayX account number), `RAZORPAYX_WEBHOOK_SECRET`, and the existing `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`. Without all four the button does not appear.
- In the RazorpayX dashboard, add a webhook to `https://<api host>/api/webhooks/payouts/razorpayx` for `payout.processed`, `payout.failed`, `payout.reversed`, `payout.rejected`, using the same secret.
- Sending moves the request to "On its way to the bank" (the money stays held). The bank's answer arrives by webhook: processed marks it paid with the bank reference (UTR) and tells the organizer; failed or reversed returns the money to the organizer's available balance and tells them why.
- If Razorpay refuses the request outright, it goes back on the waiting list with the reason. If the answer is unclear (network), the request stays "on its way" with a "Send again" button; the retry repeats exactly the same transfer request (same idempotency key, same destination), so it cannot pay twice.
- Transfers up to ₹5 lakh go by IMPS, larger ones by NEFT.
- A bank account is sent as saved at the time of the request. Test this end to end with Razorpay test keys before using real money; it has only been tested against a fake client so far.

- If the bank's answer never arrives (a webhook was missed), the row shows **Check with Razorpay**. It asks RazorpayX for the payout's status and applies the answer exactly like the webhook: processed marks it paid, failed or reversed returns the money once, and queued or processing leaves it alone. It is read-only on Razorpay's side, so it can never pay twice.
