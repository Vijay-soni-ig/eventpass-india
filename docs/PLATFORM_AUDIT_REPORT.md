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
| U-02 | Visitor | Confirmed checkout screen | Order summary still said "Reserved when you continue" after the order was confirmed | No pre-order note once confirmed | Note rendered for every step | P3 | Hidden on the confirmed step (#1436) | Rendered confirmed screen before and after | FIXED (#1436) |
| U-03 | Organizer | Onboarding, step 2 | A bad website address showed only the server's "Invalid input" | Tell the user what to enter | No client check | P3 | Client check with "Enter a full web address, such as https://example.com" (#1436) | Regex checked on 7 inputs; the live check was not possible because a completed step skips validation | FIXED (#1436), live check NOT TESTED |
| U-04 | Organizer | Edit event | The State field reads "Select state" for an event whose city is set, because events store only the city | Either show the state or not ask for it | State and country only help pick the city | P3 | None (needs a schema decision) | Observed | OPEN |
| U-05 | Platform admin | KYC review queue | "Review documents" opened the exhibitor on the Business tab | Open on the KYC tab with the documents | Link had no tab | P3 | Detail page accepts `?tab=` (known names only); queue links to `?tab=kyc` (#1449) | Browser: lands on KYC tab; E2E updated | FIXED (#1449) |
| D-01 | Platform admin / finance | Payments list and exports | Free (₹0) ticket orders were stored under the configured gateway (shown as "Razorpay · Paid"); the `provider === "free"` guards in refunds and cancellation never matched them | ₹0 orders recorded as provider "free" | Both checkout paths used the gateway name for ₹0 payments | P3 | Provider "free", no payment account, when the total is 0 (#1450) | 2 tests failed on old code (`mock`), pass now | FIXED (#1450), existing rows not rewritten |
| A-08 | Visitor | Seat selection | One account could hold any number of seats by opening many unpaid orders, blocking a sell-out for the hold time | Holds limited like a single order | No per-account limit on holds | P2 | Unexpired holds of a ticket type plus the new seats must stay within its "max per order"; 409 `SEAT_HOLD_LIMIT` on both checkout paths (#1452) | Test failed on old code, passes now | FIXED (#1452) |
| A-09 | Visitor | Seat assignment at payment | A seat could be moved onto another buyer's ticket if their hold landed between reading and assigning | Seat stays with the buyer who holds it | Read without a lock, update by id only | P3 | Held seats locked before reading; update only while still held by this reservation (#1452) | Seat suite 18/18 | FIXED (#1452) |
| A-10 | Organizer / check-in | Zoned event without an end date | A used ticket could get back in on any later day | Event ends on its start day | Missing end date was treated as "never ends" | P3 | Last day falls back to the start date (#1452) | Test failed on old code (200), passes now (409) | FIXED (#1452) |
| U-06 | All | Keyboard | "Skip to main content" jumped to the page root, so the next Tab went to the header or cookie banner | Next Tab lands in the page content | Link target was `#root` | P3 | The link focuses the page's `<main>` (#1452) | Browser on `/` and `/events`: focus on MAIN, next Tab inside main; 4 unit tests | FIXED (#1452) |
| U-07 | Platform admin | Dashboard "Attention required" | Timestamp contrast 3.36:1 (below 4.5:1) | WCAG AA text contrast | `text-muted-foreground/70` | P3 | Full muted colour (#1452) | Contrast scan of 16 pages: this was the only failure | FIXED (#1452) |
| U-08 | Organizer / exhibitor / admin | Every dashboard screen | All signed-in screens had the same tab title, so a screen reader announced the same title on each navigation (WCAG 2.4.2) | A title per screen | Only public pages set titles | P2 | Title from the matching sidebar item, e.g. "Payments \| Organizer \| ExhibitTix", unless the page sets its own (#1455) | Browser: 8 screens on load and after sidebar clicks; 3 unit tests | FIXED (#1455) |
| U-09 | Visitor | Sign-in page | No H1 | One H1 per page | Card title rendered as h3 | P3 | Heading is the page H1 (#1455) | Browser scan | FIXED (#1455) |
| A-11 | Organizer | Seat list after the event | Reading the seat list returned 409 once the event was completed or cancelled | Organizer can see who sat where; changes stay refused | Read went through the change path | P3 | Read-only path without locks or the closed check (#1454) | Test failed on old code (409), passes now | FIXED (#1454) |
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
| Public | Accessibility spot check on 7 pages: no unnamed buttons or links, no unlabeled form fields, `lang`, `main` landmark present | PARTIAL PASS (not a full WCAG audit; no screen-reader testing) |
| All | Contrast scan of 16 pages across roles (computed text colours) | PASS after U-07 (white text on photos with a dark gradient was checked by eye, not a failure) |
| All | Keyboard on 8 pages: every focusable element shows a visible focus ring; first Tab is the skip link | PASS after U-06 |
| All | Screen-reader-oriented scan of 20 pages across the four roles: images without alt, unnamed buttons/links/dialogs, duplicate ids, `main` landmark, one H1, page titles | PASS after U-08 and U-09; some pages skip a heading level (h1 to h3), advisory only. Not a test with a real screen reader |
| Security | Review of the seat-selling and refund-window PRs (#1438-#1448): no high findings; A-08 to A-10 fixed | PASS for the fixed items; two minor notes left open (companion-seat rule checked only at hold time; organizer seat list refused after the event ends) |
| Security | Two static route-by-route security reviews (routes #1350-#1428) found A-01 to A-06, all fixed; other route families reviewed were correctly scoped | PARTIAL PASS (static reading, not a live penetration test) |

## 2b. Browser click-through results (2026-12-17, local seed data)

| Journey | Steps exercised | Result |
|---|---|---|
| Visitor | Open event, choose ticket, details step, free ticket, confirmation with QR, ticket appears in My tickets, ticket detail (QR, PDF, transfer, calendar) | PASS |
| Visitor | Over-capacity: UI stops at remaining stock; 2 simultaneous API purchases for the last ticket gave exactly one order and one 409 SOLD_OUT | PASS |
| Organizer | Sign-up (weak and mismatched password rejected), onboarding wizard (4 steps), dashboard checklist, create event, add ticket type (negative price and zero capacity rejected), publish, enable Check-in | PASS |
| Organizer | Plan limit: second event on the Starter plan refused with a clear upgrade message | PASS |
| Check-in | Find ticket by code, check in, counters update, second attempt refused server-side ("already been checked in"); another organizer and a visitor get 403 | PASS |
| Exhibitor | Discover, event page, apply; progress tracker and KYC notice shown; cancelled and rejected applications explained | PASS (approval, KYC, stall booking and payment NOT TESTED in the browser: the owning organizer's login is not in the seed; CI runs the linked-exhibition lifecycle) |
| Platform admin | Cities: create, edit, archive (with confirmation), restore | PASS |
| Exhibitor | KYC: bad PAN and a .txt file rejected with clear messages; PAN and registration documents uploaded; submitted | PASS |
| Platform admin | KYC review: start review, approve each document (reject needs a reason); workflow becomes verified with reviewer and time; private document downloads only for the admin (anonymous 401, other exhibitor, organizer and owner 403 on the admin route) | PASS |
| Exhibitor | After KYC: select stall (38 listed, cheapest first), reserve with a 60-minute hold, add-ons, payment summary with refund policy; Pay disabled until terms accepted | PASS |
| Exhibitor | Payment at the gateway | BLOCKED: Pay opens the real Razorpay checkout; live payment is deferred, so not driven |
| Exhibitor | Invoice for a confirmed booking (seller, buyer, GSTINs, paid, print/PDF); another business gets 404 "Invoice unavailable" | PASS |
| Organizer | Floor plan editor: loads with setup guide; place a stall (12 to 13 of 40), undo (back to 12), visitor preview with status legend | PASS |
| Organizer | Refund dialog: original, refunded and remaining amounts; ticket orders full refund only; reason required (not submitted: it would call the gateway) | PASS (UI only) |
| Platform admin | Refunds: no refund action on the platform payments list; refunds are issued by organizers, the admin can filter by refunded status | Observation (by design) |
| Organizer | Venue: required fields, latitude out of range rejected with a clear message, valid venue created and listed | PASS |
| All | Password recovery: identical message for an existing and an unknown email (no account discovery); malformed email rejected | PASS |
| All | Role access matrix in the browser (visitor, exhibitor, organizer, admin against `/platform`, `/organizer`, `/exhibitor-dashboard`): other roles' areas show the access-denied page and make no data calls; own areas load | PASS (UI level; API authorization covered by the backend tests and the two security reviews) |

## 3. Tests run in this audit

- Frontend: `vitest run` 95 files, 551 tests, all passed. `tsc --noEmit` clean.
- SEO server tests (`productionSeoVerifier`, `seo-validation`, `seoRoutes`): 24/24 passed after the sitemap change.
- CI on PR #1434: shards 1-4, migration upgrade path, audit, quality, linked-exhibition lifecycle passed; browser E2E was still running when this report was written.

## 4. Not tested in this audit (honest list)

Write actions on most other admin screens; paid checkout and submitted refunds (both reach the external gateway); organizer approval of an exhibitor application in the browser (covered by the CI lifecycle E2E); payment webhook and idempotency behaviour (covered by existing backend tests, not re-run here; live Razorpay remains deferred by decision); concurrency tests for stall double-booking and ticket capacity (existing backend tests cover them in CI); tablet visual review (only overflow was checked); Core Web Vitals on production; screen-reader testing. These are NOT TESTED, not passed.
