# Autonomous work status

Last updated: 2026-12-18. Read this first in a new session, then check `git status`, `git log origin/main` and open PRs, and resume from "Next steps".

## Completed
- Google tag on every page (#1425); online/hybrid event join link and its surfaces (#1426-#1428).
- Security review 1 and 2 fixes: #1429 (join-link leak, reminder recipients), #1430 (organizer messages), #1431 (exhibitor bank/tax and organizer id leaks), #1432 (pre-account takeover), #1433 (Vite advisory).
- Platform audit (browser crawl of admin, organizer, exhibitor, public screens; mobile overflow; accessibility spot check) and the reports `PLATFORM_AUDIT_REPORT.md`, `SEO_IMPLEMENTATION_REPORT.md`, `PRODUCTION_READINESS_REPORT.md`.
- SEO fixes: plain `/events` indexable and `/exhibitions` out of the sitemap (#1434); FAQPage markup on `/help`, `/organizers`, `/pricing` (PR with the reports).
- Organizer seat list readable after the event (#1454); a tab title per dashboard screen and an H1 on sign-in (#1455).
- Seat-selling security review fixes and accessibility fixes (#1452): seat hold cap per account, locked seat assignment, one-day re-entry, skip link to `<main>`, admin timestamp contrast.

## Merged 2026-12-18 (owner authorized merging)
- #1457 (#926): exhibitor payment history and buyer booking lists no longer return another party's stall data, the organizer's split, raw gateway metadata or `ownerId`; `/uploads/participant-documents` is no longer served statically.
- #1458 (#926): a captured retry after a failed attempt is confirmed by the webhook and flagged if stuck.
- #1459: Check-in no longer requests ticket areas for an exhibition's own event.
- #1460: phone `/events` filters behind one button; one action in the event page bottom bar.
- #1462 (#926): buyer responses (ticket checkout, replay, my orders, `/api/payments/:id`, verify, exhibitor stall payment start/resume) drop `organizerAmount`, `platformRevenueAmount`, `metadata`, `paymentAccountId`, `pricingVersionId` (`server/src/lib/buyerPayment.ts`).
- #1463: the analytics tag never runs on sign-in, account, ticket or payment pages, also after in-app navigation (one reload per tab, `AnalyticsRouteGuard`); `/my-tickets` added; the consent notice is not shown on those pages.
- Still open: #925 needs a deployed reproduction; #930/#931 need hosted-staging acceptance. Checked and fine: phone checkout steps 1-3 (details prefilled, reserve in under 1s), public endpoints expose no private fields (organizer `kycStatus` is the intended verified badge).

## Pending (in priority order)
0. (Cause found 2026-12-20 for the touch test in the same spec: it measured two buttons while the sheet was still sliding in; fixed in #1497.) Intermittent E2E: `e2e/floor-plan.spec.ts` "visitors see the published plan..." failed (with its retry) on the `main` run for bf090b54 (`floor-plan-summary` not visible on `/exhibition/seed-exhibition-1`), but passed on #1462's own run and on the next `main` run (ea132051) with the same code. Workers = 1, so not a cross-spec race. Next time it fails, download the run's screenshots before re-running.
1. A test with a real screen reader (NVDA/VoiceOver) needs a person; the automated scan is done. Advisory: some pages skip a heading level. Seat note left as is: the companion-seat rule is checked at hold time only (a later cancellation of the wheelchair ticket leaves the companion ticket valid, which is acceptable).
2. Paid checkout and submitted refunds can only be exercised with a payment gateway in test mode; live Razorpay is deferred by the owner.
3. After deploy: `seo:verify:production`, Search Console sitemap submission, Google tag "Test installation".
4. (Closed 2026-12-20) The edit-event page no longer has a State field, so the old "Select state" note no longer applies. Events keep a venue name and city; a venue record has its own state.

Done since the last update: browser click-throughs for exhibitor KYC, admin KYC review, stall reservation to the gateway hand-off, invoice and its isolation, floor plan editing, refund dialog. Cookie consent (#1439) and the real 404 status (#1441) were done by others.

## Files modified in this phase
`src/pages/EventDiscovery.tsx`, `server/src/routes/sitemap.ts`, `scripts/verify-production-seo.mjs`, `src/lib/faqSchema.ts` (+test), `src/pages/HelpCenter.tsx`, `src/pages/Organizers.tsx`, `src/pages/Pricing.tsx`, `src/components/home/Rail.tsx`, `docs/*_REPORT.md`, this file.

## Tests executed
Frontend 551/551 pass; `tsc` clean; SEO server tests 24/24 pass; CI on #1434: all checks except the browser E2E passed when last read (E2E being waited on). Full backend suite runs in CI only; not run locally this phase.

## Known blockers
Deploy on hold (owner decision). Live Razorpay deferred. Hosted staging, monitoring and backup drill are outside the repo. Google sign-in button 403 on localhost is an origin setting in the Google client.

## Working-tree note
The user's own uncommitted edits (`package.json` predev script, `scripts/stop-dev.mjs`, `server/package-lock.json`) must never be committed or reverted by the agent; add files by name.

## Next steps
1. `gh pr list`; sync local `main` with `origin/main`.
2. Pick pending item 1 (or the seat notes) with a throwaway browser session per role (token goes in `localStorage` key `eventpass_token`; seed password in `server/prisma/seed.ts`).
