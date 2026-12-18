# Autonomous work status

Last updated: 2026-12-18. Read this first in a new session, then check `git status`, `git log origin/main` and open PRs, and resume from "Next steps".

## Completed
- Google tag on every page (#1425); online/hybrid event join link and its surfaces (#1426-#1428).
- Security review 1 and 2 fixes: #1429 (join-link leak, reminder recipients), #1430 (organizer messages), #1431 (exhibitor bank/tax and organizer id leaks), #1432 (pre-account takeover), #1433 (Vite advisory).
- Platform audit (browser crawl of admin, organizer, exhibitor, public screens; mobile overflow; accessibility spot check) and the reports `PLATFORM_AUDIT_REPORT.md`, `SEO_IMPLEMENTATION_REPORT.md`, `PRODUCTION_READINESS_REPORT.md`.
- SEO fixes: plain `/events` indexable and `/exhibitions` out of the sitemap (#1434); FAQPage markup on `/help`, `/organizers`, `/pricing` (PR with the reports).
- Organizer seat list readable after the event (#1454); a tab title per dashboard screen and an H1 on sign-in (#1455).
- Seat-selling security review fixes and accessibility fixes (#1452): seat hold cap per account, locked seat assignment, one-day re-entry, skip link to `<main>`, admin timestamp contrast.

## Current task (2026-12-18 brief: open PRs, do not merge without explicit authorization)
Open PRs, none merged:
- #1457 (#926): exhibitor payment history and buyer booking lists returned the live stall row (another exhibitor's participation id, organizer buyer details, hold note), the organizer's settlement split, raw gateway metadata and `ownerId`; `/uploads/participant-documents` served statically in local-storage mode.
- #1458 (#926): a captured retry after a failed attempt was rejected by the webhook ("identity mismatch") and never flagged as stuck.
- #1459: Check-in made a failing ticket-areas request for an exhibition's own event.
- #1460: visitor on a phone: filters behind one button on `/events`; single action in the event page bottom bar.
- #925: Sales loads and reconciles locally for biz1/biz3 (2026-12-18); still needs the deployed reproduction.
- #930/#931: no repo-side gap found beyond the tracker; hosted-staging acceptance only.
- Checked and left as is: event creation (type, then one form, only the title required); platform mobile nav label "Events" (the full "Exhibitions" truncates at 390px); every inventory-holding POST is rate limited.
- Low, not fixed: ticket order responses include the payment row with `organizerAmount` (derivable from the fees shown) and raw gateway metadata.

## Pending (in priority order)
1. A test with a real screen reader (NVDA/VoiceOver) needs a person; the automated scan is done. Advisory: some pages skip a heading level. Seat note left as is: the companion-seat rule is checked at hold time only (a later cancellation of the wheelchair ticket leaves the companion ticket valid, which is acceptable).
2. Paid checkout and submitted refunds can only be exercised with a payment gateway in test mode; live Razorpay is deferred by the owner.
3. After deploy: `seo:verify:production`, Search Console sitemap submission, Google tag "Test installation".
4. Open P3: edit-event State field shows "Select state" because events store only the city (needs a schema decision).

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
1. `gh pr list`: #1457-#1460 (and this docs PR) await the owner's merge decision; each was green on its exact head when last checked. If merged, sync local `main`.
2. Pick pending item 1 (or the seat notes) with a throwaway browser session per role (token goes in `localStorage` key `eventpass_token`; seed password in `server/prisma/seed.ts`).
