# ExhibitTix platform audit report

Audit period: 2026-12-16 to 2026-12-17. Environment: local dev stack (web :8080, API :4000, seeded dev database), CI on GitHub Actions. Nothing here was run against production, and no production data was touched.

Status words: **PASS** (run and passed), **PARTIAL PASS**, **FAIL**, **BLOCKED** (needs something outside the repo), **NOT TESTED** (not run in this audit).

## 1. Issue register

| ID | Role | Area | Problem | Expected | Root cause | Priority | Fix | Verification | Status |
|---|---|---|---|---|---|---|---|---|---|
| A-01 | Visitor / any | Sign-in with email code or Google | Someone could sign up with a stranger's email and a password they knew; when the real owner later signed in by code or Google they landed in that account, and the attacker's password and sessions kept working | An account whose email was never confirmed must not stay under the first claimer's control | Sign-in methods that prove email ownership did not reset the old credentials | P0 | #1432: password made unusable, sessions revoked on first proof of email ownership | 2 regression tests, each shown to fail on the old code | FIXED |
| A-02 | Organizer staff / Exhibitor | Organizer payment list | Any team member with payment view received each exhibitor's bank account, IFSC, GST, PAN, address and payment metadata | Only company name and payment facts | `include: { business: true }` returned the whole row | P0 | #1431: explicit select, metadata omitted | 2 tests, shown to fail on old code | FIXED |
| A-03 | Visitor | Paid ticket reservations | The whole Event row, including the private online join link, was returned to anyone who reserved a paid ticket | Join link only for current ticket holders / confirmed registrants | `include: { event: true }` | P1 | #1429: fixed select | test shown to fail on old code | FIXED |
| A-04 | Visitor | Event reminders | Reminders went to the original order buyer, not the current ticket holder (transfers, cancellations) | Current holders only | Recipient query joined orders | P1 | #1429 | test | FIXED |
| A-05 | Organizer | Messages to attendees | Link filter missed bare domains; hold flag ignored; daily limit could be raced | Holds respected, limit exact | Check-then-insert without a lock | P2 | #1430: broader pattern, hold check, row lock in a transaction | 6 parallel sends give exactly 3 sent and 3 refused | FIXED |
| A-06 | Public | Discovery and recommendation lists | Organizer's internal user id was returned | Not exposed | `ownerId: true` in selects | P2 | #1431 | tests | FIXED |
| A-07 | All | Build and CI | New critical Vite advisory (dev server remote code execution) failed the audit gate on every PR | No known critical advisories | Vite 7.3.7 | P1 | #1433: Vite 7.3.8 | audit green, 549 frontend tests | FIXED |
| S-01 | Public / search | `/events` | The main discovery page rendered `noindex,follow` although it is in the sitemap; only filtered landing pages could be indexed | The bare first page is indexable; filtered, searched, sorted, past and later pages stay noindex | Robots was `isSeoLanding ? index : noindex` with no case for the plain list | P1 | #1434 | Rendered robots in a browser for `/events`, `?page=2`, `?city=Pune`; SEO tests 24/24 | FIXED |
| S-02 | Public / search | `/exhibitions` | Listed in the sitemap but canonical points at `/events` and the page is noindex | Sitemap lists only canonical, indexable URLs | Duplicate route | P3 | #1434: removed from sitemap and from the production verifier | SEO tests 24/24 | FIXED |
| S-03 | Public / answer engines | `/help`, `/organizers`, `/pricing` | Visible FAQs had no FAQPage markup | Markup identical to the visible Q&A | Not implemented | P2 | `src/lib/faqSchema.ts` and the three pages | Rendered JSON-LD in a browser (9, 5 and 8 questions); 2 unit tests; 551/551 frontend tests | FIXED (PR pending) |
| U-01 | Visitor | Homepage at tablet width (820px) | Page scrolled sideways by 4px: the carousel arrows sit 20px outside a container with 16px padding | No horizontal scroll | Arrow offset larger than page padding | P3 | Arrows offset 12px (`Rail.tsx`) | Overflow measured before (824 vs 820) and after in a browser | FIXED (PR pending) |
| O-01 | Public | Unknown URLs | The SPA answers HTTP 200 for unknown paths ("soft 404"); the page is `noindex` | A real 404 status needs the web server or pre-rendering | Client-side routing | P2 | None in code | Observed | OPEN (deployment decision) |
| O-02 | Visitor | Google sign-in on localhost | Google's button returns 403 on `localhost` | Authorised origin in the Google client | Environment configuration | P3 | None needed in code | Observed | BLOCKED (config) |
| O-03 | Public | Cookie consent for the Google tag | The tag loads for everyone | A consent decision | Product and legal | P2 | None | n/a | OPEN (needs owner decision) |

## 2. What was verified, by role

| Role | Check | Result |
|---|---|---|
| Platform admin | 22 screens opened after login: no crash, no console error, no failed API call | PASS (seed data) |
| Organizer | 23 screens: same checks; `/organizer/analytics` redirects to `/organizer/event-analytics` by design | PASS (seed data) |
| Exhibitor | 20 screens: same checks; `/exhibitor-dashboard/attendees` redirects to leads by design | PASS (seed data) |
| Visitor / public | 15 public and account routes rendered; titles, descriptions, canonical, robots, one H1, JSON-LD | PASS (`/auth` has no H1 by design and is noindex) |
| All | Mobile width 390px: no horizontal overflow on 80 routes | PASS |
| All | Tablet width 820px: 80 routes checked; one overflow found on the homepage (U-01), fixed | PASS after fix |
| Public | Accessibility spot check on 7 pages: no unnamed buttons or links, no unlabeled form fields, `lang`, `main` landmark present | PARTIAL PASS (not a full WCAG audit; no screen-reader or contrast testing) |
| Security | Two static route-by-route security reviews (routes #1350-#1428) found A-01 to A-06, all fixed; other route families reviewed were correctly scoped | PARTIAL PASS (static reading, not a live penetration test) |

## 3. Tests run in this audit

- Frontend: `vitest run` 95 files, 551 tests, all passed. `tsc --noEmit` clean.
- SEO server tests (`productionSeoVerifier`, `seo-validation`, `seoRoutes`): 24/24 passed after the sitemap change.
- CI on PR #1434: shards 1-4, migration upgrade path, audit, quality, linked-exhibition lifecycle passed; browser E2E was still running when this report was written.

## 4. Not tested in this audit (honest list)

Click-through of create, edit, delete, archive and restore actions in the browser for every screen; the full visitor purchase to check-in journey and the exhibitor stall-booking journey in a browser; payment webhook and idempotency behaviour (covered by existing backend tests, not re-run here; live Razorpay remains deferred by decision); concurrency tests for stall double-booking and ticket capacity (existing backend tests cover them in CI); tablet visual review (only overflow was checked); Core Web Vitals on production; screen-reader testing. These are NOT TESTED, not passed.
