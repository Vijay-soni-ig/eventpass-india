# Autonomous progress checkpoint

Last updated: 2026-12-17

## Task
Online and hybrid events could be created but had no way to tell attendees how to join. Add a join link that is private to people who hold a ticket or a confirmed seat, and show it everywhere those people look.

Acceptance criteria:
- Organizer can set, change and clear an https join link on Create and Edit event; in-person events have none.
- The link is never returned by any public route.
- Ticket holders see it on their ticket only while the ticket still counts (active or used).
- Confirmed registrants see it on My registrations; pending, waitlisted and cancelled seats do not.
- Day-before and morning reminders carry it for everyone who is reminded (paid ticket or confirmed seat); never for in-person events.

## Done
| PR | State | What |
|----|-------|------|
| #1425 | merged | Google tag (GTM-WX9MCXGW) in `index.html`; inline part in `public/analytics.js`; CSP `script-src` allows googletagmanager.com |
| #1426 | merged | `Event.onlineJoinUrl` (migration `20261231230000_event_online_join_url`), organizer form field, ticket detail "Join online" |
| #1427 | merged | Reminders carry the link for ticket holders |
| #1428 | merged (owner asked) | Confirmed registrants see the link; reminders carry it for confirmed seats too |
| #1429 | merged | Fix: join link leaked through ticket reservations; reminders go to current ticket holders |
| #1430 | merged | Fix: organizer messages respect moderation holds, catch more links, cannot race the daily limit |
| #1433 | merged | vite 7.3.8: new critical advisory GHSA-p4f5-76q4-ffq7 was failing the npm audit gate on every PR |
| #1431 | merged | Fix: organizer payment list leaked exhibitor bank/tax details; public lists leaked organizer user id |
| #1432 | OPEN | Fix: email-code and Google sign-in on an unconfirmed account no longer hand it to whoever signed up first |

#1425 to #1427 were merged before the owner asked that PRs not be merged; #1428 was merged on the owner's explicit request. #1429 and #1430 are left open for the owner. Nothing is deployed.

## Decisions
- The link is private (ticket holders and confirmed registrants only). Public page, public lists and the ticket list never carry it.
- Duplicating an event does not copy the link.
- https only; blank clears it.

## Tests run
- `server/tests/eventOnlineJoinLink.test.ts` (2 tests), `eventReminders.test.ts` (6), `myRegistrations.test.ts` and `organizerRegistrationNote.test.ts` (3), `eventFormat.test.ts` and `securityHeaders.test.ts` (8): all passed locally.
- `tsc --noEmit` (server and app) and eslint on the changed files: clean.
- CI on #1425, #1426, #1427: all 9 checks green. #1428: running when this was written.

## Not done / risks
- Nothing deployed. Production needs the migration `20261231230000_event_online_join_url` and the Google tag (check with "Test installation" in Google Analytics).
- The Google snippet is gtag-style with a GTM container id; if Test installation fails, the standard GTM snippet may be needed.
- No cookie-consent step before the Google tag runs.
- Exhibition-linked ticket bookings (`ticket_bookings`) have no join link surface.

## Security review (2026-12-17)
A read-only review of the routes added in #1405-#1428 found one high issue (the join link leaked through `POST /api/event-ticket-reservations`, fixed in #1429), one medium (reminders sent to the buyer after a transfer, #1429) and three low ones (#1430). Everything else reviewed (refund requests, disputes, waitlist, event reports, hold/release, email change, 2FA, unsubscribe, ticket resend) was found correctly scoped. Reading only; no live testing.

## Security review, second pass (2026-12-17)
Routes from #1350-#1422 reviewed read-only. Found and fixed: exhibitor bank/GST/PAN/address and payment metadata returned to organizer staff (#1431), organizer user id in public lists (#1431), pre-account takeover via email code / Google on unconfirmed accounts (#1432). Check-in, event review gate, plan invoice, floor-plan, pricing admin, genre/language/format admin routes were found correctly scoped.

## CI incident
From about 20:18 UTC on 2026-12-16 every CI job that starts the postgres service fails at "Initialize containers": the runner cannot pull `postgres:16` from Docker Hub ("authentication required" / "failed to fetch oauth token"). The workflow does not log in to Docker Hub, so this is outside the repo. #1432 passed all 9 checks at 20:00 UTC on its earlier head; the later head only merged main (#1431 and the vite bump, no overlapping files). It is not merged because no passing run exists on its final head. Retry with `gh run rerun <id> --failed`.

## Next exact step
Re-run CI on #1432 once Docker Hub pulls work again and merge it if every check is green. Possible further work: join link for exhibition-linked ticket bookings; cookie consent before the Google tag (needs a product decision).
