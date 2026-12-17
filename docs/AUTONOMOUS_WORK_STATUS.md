# Autonomous work status

Last updated: 2026-12-17. Read this first in a new session, then check `git status`, `git log origin/main` and open PRs, and resume from "Next steps".

## Completed
- Google tag on every page (#1425); online/hybrid event join link and its surfaces (#1426-#1428).
- Security review 1 and 2 fixes: #1429 (join-link leak, reminder recipients), #1430 (organizer messages), #1431 (exhibitor bank/tax and organizer id leaks), #1432 (pre-account takeover), #1433 (Vite advisory).
- Platform audit (browser crawl of admin, organizer, exhibitor, public screens; mobile overflow; accessibility spot check) and the reports `PLATFORM_AUDIT_REPORT.md`, `SEO_IMPLEMENTATION_REPORT.md`, `PRODUCTION_READINESS_REPORT.md`.
- SEO fixes: plain `/events` indexable and `/exhibitions` out of the sitemap (#1434); FAQPage markup on `/help`, `/organizers`, `/pricing` (PR with the reports).

## Current task
Merge the PR carrying FAQ markup and the four docs once all 9 CI checks are green.

## Pending (in priority order)
1. Remaining browser click-throughs: exhibitor KYC, stall booking, payment and invoice (needs an organizer login for the seeded Journey Expo, or a fresh organizer with an exhibition); organizer venue and floor plan; admin refunds and user management; paid ticket checkout. Done and passing: visitor free ticket to QR, capacity race, organizer sign-up to publish, check-in with duplicate refusal, admin cities CRUD.
2. Full accessibility pass (contrast, keyboard, screen reader).
3. Cookie consent for the Google tag (needs owner decision).
4. Real 404 status for unknown URLs (needs web-server or pre-render change).
5. After deploy: `seo:verify:production`, Search Console sitemap submission, Google tag "Test installation".

## Files modified in this phase
`src/pages/EventDiscovery.tsx`, `server/src/routes/sitemap.ts`, `scripts/verify-production-seo.mjs`, `src/lib/faqSchema.ts` (+test), `src/pages/HelpCenter.tsx`, `src/pages/Organizers.tsx`, `src/pages/Pricing.tsx`, `src/components/home/Rail.tsx`, `docs/*_REPORT.md`, this file.

## Tests executed
Frontend 551/551 pass; `tsc` clean; SEO server tests 24/24 pass; CI on #1434: all checks except the browser E2E passed when last read (E2E being waited on). Full backend suite runs in CI only; not run locally this phase.

## Known blockers
Deploy on hold (owner decision). Live Razorpay deferred. Hosted staging, monitoring and backup drill are outside the repo. Google sign-in button 403 on localhost is an origin setting in the Google client.

## Working-tree note
The user's own uncommitted edits (`package.json` predev script, `scripts/stop-dev.mjs`, `server/package-lock.json`) must never be committed or reverted by the agent; add files by name.

## Next steps
1. `gh pr list`, confirm the docs/FAQ PR merged; sync local `main` (stash the user's edits if the pull is blocked, then pop).
2. Start pending item 1 with a throwaway browser session per role (token goes in `localStorage` key `eventpass_token`; seed password in `server/prisma/seed.ts`).
