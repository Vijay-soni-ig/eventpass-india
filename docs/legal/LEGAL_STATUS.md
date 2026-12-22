# Legal pages: status and maintenance (internal)

**Not reviewed by a lawyer.** The public pages were written by the ExhibitTix team and Claude to match how the product works and
Indian law as understood on 2026-12-07. No lawyer has checked them. The pages themselves do not say "draft"; this note is where
that fact is kept. Get a lawyer to review them when the business can afford it, and before any large customer or enterprise contract.

## Where each page lives

| Page | Route | File |
|---|---|---|
| Terms of service | `/terms` | `src/pages/TermsOfService.tsx` |
| Privacy policy | `/privacy` | `src/pages/PrivacyPolicy.tsx` |
| Refund and cancellation | `/refund-policy` | `src/pages/RefundPolicy.tsx` |
| Grievance redressal | `/grievance` | `src/pages/Grievance.tsx` |
| Pricing (fees, founding offer) | `/pricing` | `src/pages/Pricing.tsx` |

Platform > Site pages can replace Terms, Privacy and Refund. Until a text is saved there, the editor shows the built-in one from the files
above; once saved, later code changes to these files no longer reach the public page, and the editor warns about that.

Owner-supplied values: `src/lib/legalEntity.ts` (legal name, court city, last-updated date).
Office address, support phone and Grievance Officer: Super Admin > Settings.

## Facts the pages rely on (change the page when any of these changes)

- ExhibitTix is an intermediary; the organizer is paid through their own Razorpay or direct UPI (ExhibitTix never holds that money) or, when Platform > Payouts has managed payments switched on and the organizer picks it, ExhibitTix collects and pays out. The Terms are written to be true with the switch on or off, and point to Settings for the waiting period and minimum payout.
- 0% commission unless a platform fee is published (Terms, Refund policy and Pricing read the live value); plan fees only; gateway fee passed through at the organizer's choice.
- No GST charged (company not GST-registered, CA advice 2026-12-04).
- Founding offer: first 50 organizers, first Growth event free, 50% off for 24 months; Growth Annual Rs 99,000 before 31 Mar 2027.
- Organizers set event refund rules. Cancelling an event refunds all paid orders automatically (checked-in and free skipped).
- Plan-fee refunds are full refunds decided by Super Admin. The "7 days" request window and the banner refund wording are our proposed policy, not code limits.
- No ad or analytics trackers. Token and preferences live in browser local storage; sessions last 8 hours.
- DPDP: consent recorded at signup (`TERMS_VERSION` in `server/src/lib/consent.ts`), data download and erasure request in Account settings, erasure anonymises, payment/order/tax records kept, retention job (login codes 7 days, read notifications 365 days).
- Grievance: acknowledge in 48 hours, resolve within one month (E-Commerce Rules 2020).
- Guides and updates emails: opt-in box starts unticked, consent text and time stored, signed unsubscribe link per person, erased with the account. The list is exported to a mailing tool: name that tool in the Privacy policy (section 4) if it is not Resend, and put each person's unsubscribe link in every email.
- Service providers named: Razorpay, Resend, OpenStreetMap tiles, cloud hosting, browser push.

## When you change a page

Bump `LEGAL_LAST_UPDATED` and `TERMS_VERSION` if people must re-accept. Re-check this table. See also `docs/ops/DATA_BREACH_RUNBOOK.md`.
