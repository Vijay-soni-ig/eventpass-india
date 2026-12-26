# Autonomous progress checkpoint

Last updated: 2026-12-26

## Task
Make the exhibition floor plan an experience nobody else offers, built only from data we already store (rotated stall boxes, plan scale, aisles/entrances/pillars/stage, exhibitor logos, booking times, per-stall leads). Seven PRs, exhibitors first:

1. Living 3D hall for exhibitors (2D/3D switch on the exhibit page and the stall picker)
2. Stand in your stall: preview your own logo on a booth, visibility score, distances, neighbours
3. Walk the aisles: first-person walkthrough
4. Visitors: 3D on the event page + My route (pick exhibitors, shortest walk, fly-through, saved route)
5. Organizer 3D preview + sell-out time-lapse (downloadable video)
6. Live hall pulse: booths glow by lead scans during the event
7. Booth postcard: shareable "Find us at Hall X, Stall B14" image

## Done
| PR | State | What |
|----|-------|------|
| #1589 | merged | Floor plan, next phase (first release, item 1): visitors search the hall map by company or stall number, across halls, and the map opens that hall and flies to the stall |
| #1591 | merged | First release, item 2: zoom buttons, stall names on hover and tap-the-floor-to-walk in 3D; the 2D/3D choice is remembered |
| #1593 | merged | First release, item 3: a stall has its own link (`/event/:id?stall=`), "Share this stall", and a QR code on the exhibitor's postcard (`qr.png?stall=`). Links are offered only for a public event and a paid stall |
| #1594 | merged | First release, item 4: the visitor's stall card shows logo, verified badge and what the company exhibits (new `exhibitor_businesses.products`), plus its line, website and profile when it is in the public directory; the map and exhibitor lists can be searched by product |
| #1596 | merged | First release, rest of item 2: full screen for the visitor hall map. It fills the browser window (not the Fullscreen API, which iPhones lack for part of a page), with the stall details kept on the map |
| #1597 | merged | Second release, items 5 and 6: "Find your way" under the visitor hall map. The visitor says where they are (list, "I am here" on a stall, or a sign's link `/event/:id?here=<stall or element id>`), and gets turn-by-turn steps by landmark to a stall or to the nearest restrooms, food, info desk or exit; drawn on 2D and 3D, a pin marks them, and "My route" starts there too. Organizers print "You are here" signs with QR codes from the Live tab (`POST /api/exhibitions/:id/hall-sign-codes`); a sign also carries the stall beside it (`&near=`), because entrances get new ids when a plan is republished. Next: visit progress (7), weak internet (9), stage schedule (8) |
| (this PR) | open | Second release, item 7: visit progress. Stops on "My route" are ticked off; the walk to the rest starts at the stall just ticked, with "Directions to" the next stop. Ticks stay on the phone (local storage), not in the account. Next: weak internet support (9), stage schedule (8) |
| #1558 | merged | 1. 3D hall: three.js view behind a 2D/3D switch on the shared floor plan viewer, used by the exhibit page and the exhibitor stall picker |
| #1560 | merged | 2. Stand in your stall: a Location section in the stall details (passing-visitor estimate, walking distances, neighbours) and "See it with my brand in 3D" in the exhibitor stall picker |
| #1561 | merged | 3. Walk the aisles: "Walk the aisles" in the 3D toolbar puts you at eye height at the entrance; arrow keys / W A S D or the on-screen buttons walk and turn, drag looks around, Esc stops |
| #1563 | merged | 4a. My route (visitors): "Add to my route" on exhibitor cards and in stall details; the map orders the stops for the shortest walk from the entrance, draws it in 2D and 3D, and "Walk my route in 3D" walks it at eye height; kept in this browser. 3D is now offered on the visitor map too |
| #1564 | merged | 4b. My route saved to the account: a signed-in visitor's route is kept on the server (new `ExhibitionRoute` table, `/api/exhibition-routes`, own route only, only that exhibition's stalls, 30 stops at most), merged with the one in the browser on sign-in, and shown as "My route · N stops" on upcoming tickets, linking to the hall map |
| #1565 | merged | 5. Sell-out replay: in the organizer's floor plan preview, "Replay the sell-out" plays the hall filling up in 3D in booking order (booths rise in the brand colour, the camera circles, the caption counts stalls and dates), and "Download video" records it as a 1280×720 WebM with a caption bar. Booking times come from `live-stalls` (`takenAt`: first paid booking, else reservation). The preview now also names who has each stall |
| #1566 | merged | 6. Live hall pulse: the organizer's live map gets 3D and a "Visitor activity" colouring: stalls glow by lead scans in the last hour (the last 15 minutes count double), with "Busiest in the last hour" and "Quiet in the last hour" lists. New `GET /api/exhibitions/:id/live-leads` (counts only, same permission as live-stalls; a lead without a stall counts for its exhibitor's stall). "Recent bookings" also shows in 3D |
| #1567 | merged | 7. Booth postcard: on the exhibitor's stall map, "Share my stall" opens the 3D walk-in view of their own stall in their brand and draws a 1080×1350 picture of it with where and when to find them, to download as PNG or share from a phone (Web Share with files). The plan's last PR |
| #1568 | merged | e2e: the import-sheet test no longer re-measures the buttons after its poll (timing flake seen on #1567) |
| #1569 | merged | Live map follow-up: in "Visitor activity" the map stays plain with "Loading visitor activity..." until the first scans arrive (it showed "no scans" grey), and a failed load is said once, above the map; a failed refresh keeps the last scans and says so |
| #1570 | merged | e2e: organizer live map visitor activity (loading state, busiest and quiet lists) |
| #1571 | merged | 500-stall smoothness test and two fixes it found: the walking-distance maths behind "Stand in your stall" and the stall Location section is about 5× faster (identical results), and rebuilding the 3D hall (selecting a stall, filters, replay steps, live refreshes) no longer recompiles its shaders each time |
| #1572 | merged | Stall insights in a Web Worker: the walk analysis behind the stall details' Location section and "Stand in your stall" runs off the page (one shared worker, results kept per plan, falls back to the page where workers are unavailable). The Location section shows "Loading location..." for the moment it takes |
| #1573 | merged | 1,000-stall 3D freeze: selecting a stall or a preview repaints only the boards that changed (was every board in the hall), and the route and outline shaders are drawn from the first frame so their first use no longer holds the page |
| #1575 | merged | Event page "Getting there": organizers can write public transport and parking notes on the event (Edit event, in-person and hybrid only, 300 characters each; new `transit_info`/`parking_info` columns). The event page's Getting there card now also shows without a map pin, listing those notes plus the venue's public entrances (step-free marked) and open parking areas (spaces, accessible, EV charging) |
| #1576 | merged | Rate the event on its page: once an event is over, a signed-in person who went (ticket scanned or confirmed registration) sees "How was it?" at the top of the event page and rates it there (same answer as the after-event email link, same 30-day window, `/api/my-event-feedback`). The star form is shared with the email page; stars now take arrow keys, and focus stays in the card when it switches |
| #1578 | merged | Public event rating: organizers can show the average rating on the event page and event cards ("Show the rating on the event page" on their Feedback page; off by default, new `rating_public` column). Shown once 5 people have rated, as "4.6 · 128 ratings" under the title and on cards, and as schema.org aggregateRating for search |
| #1579 | merged | Organizer rating on the public profile: "★ 4.5 from 340 ratings across 3 events" in the profile's counts line, rolled up only from events that show their own rating (switched on, 5+ answers), weighted by answers; no structured data (self-shown ratings). The counts line is now sentence case ("214 followers · 12 events") |
| #1595 | open | Rating follow-ups 2: the commenter is told (in the app, and by email they can switch off) when the organizer replies, once per reply; the Feedback page gets "How it changed" (average by the day answers came in, by ticket type, and for each date of a repeating event, the user's meaning of "per session"); "Find organizers" city filter lists organizer cities (new `GET /api/public/organizer-cities`), not only cities with events. New notification type `EVENT_FEEDBACK_REPLY` |
| #1586 | merged | Rating insights: organizers get a daily feedback summary (09:00 in the event's time zone, yesterday's new answers, optional email) and a notice when the platform team takes a shown comment down; shown comments go into the event page's structured data as reviews; the organizer's event list shows each event's average, answers, "Low rating" and waiting comment reports; new public "Find organizers" page (/find-organizers: search, city, Most followed / Top rated / Most upcoming events / Newest, Rated 4+) linked from the homepage row and footer, in the sitemap |
| #1585 | merged | After the rating: one reminder 3 days after the feedback request to people who have not answered; the organizer's public reply under a shown comment (cleared when the comment changes); visitors report a shown comment and a new platform queue (Reported comments, events area) keeps it or takes it down for good; organizers see waiting reports; events list "Top rated" order and "Rated 4+" chip (past events by their own rating, upcoming by the organizer's), with the organizer's rating on cards of unrated events. New `event_feedback.reply/replied_at/removed_at` and `event_feedback_reports` |
| #1580 | merged | "What people said": organizers pick up to 6 attendee comments on their Feedback page ("Show on event page"); the event page shows them after About with first name and last initial; a picked comment that its author edits is taken off until picked again (new `event_feedback.featured_at`). The feedback form and privacy policy say so. Rating stars are yellow everywhere |

## Decisions
- Plain three.js with named imports, no react-three-fiber: r3f imports the whole three namespace (860 KB chunk vs 497 KB for the engine alone).
- three.js is its own on-demand chunk in `dist/assets/3d/`, left out of the total-JS budget like the OCR engine in `assets/ocr`; it still has to pass the 1 MiB per-file cap. Our own 3D code (about 22 KB) is counted as before.
- 2D stays the default and the keyboard-accessible view; 3D is only offered where WebGL works, and has no rise animation under reduced motion.
- Colours come only from the theme tokens and the shared element classes, read from the stylesheet at runtime (follows brand and dark mode).
- A plan without a calibrated scale is sized from the stalls' written sizes, else a 3 m typical stall.
- A stall's open (front) side faces free floor, preferring an aisle; corner stalls open two sides, islands all four.
- Passing visitors are estimated, never measured: walks from each entrance (or the middle of the front edge when the plan marks none) to every stall front and every amenity, on a 0.5 m walk grid; a walk counts for a stall when it passes within 2.5 m of an open side. Shown as a band and a percentile within the hall, with a note that it is an estimate.
- The brand preview hovers the camera straight out from the stall's open front, 13 m up, so it sees over the booths across the aisle; it is not an eye-level walk (that is PR 3).

## Tests run
- Unit: `src/components/floorplan/three/*.test.ts`, `floorPlanView.test.ts` (39 floor plan tests); full `vitest run` 693 tests passed.
- Browser (headless Chromium with WebGL) on a real 127-stall published plan: 3D opens, booth click opens the stall details, search flies to the stall, dark mode repaints, picker colouring by type; no console errors.
- E2E added: `e2e/floor-plan.spec.ts` "the published plan opens as a 3D hall..." (skips where the browser has no WebGL).
- Bundle budget: PASS, 4.05 MiB counted.
- PR 2: `src/components/floorplan/walk/stallInsights.test.ts` (routing around stalls and pillars, a front stall ranks above a corner stall, neighbours, assumed entrance, the walk from the entrance); e2e "visitors see the published plan..." now checks the Location section; browser check of the brand preview on the 127-stall plan, no console errors.
- PR 3: walk tests in `stallInsights.test.ts` (start at the entrance facing in, no walking into stalls or out of the hall, sliding along a wall); the 3D e2e now walks and stops with Esc; browser check: eye-level start, keys and pad move, Esc back to the overview, focus kept on the toolbar button, no console errors.
- PR 4a: `walk/route.test.ts` (2-opt, near stall first, unreachable stall left out), `lib/myRoute.test.ts` (per-exhibition storage, bad data ignored, cap), `visitorTone` test; browser check on the 127-stall plan with 4 stops: panel order and walk time, numbered badges and line on the 2D map, guided walk at eye height along the route, route and outlined stops in the 3D overview, no console errors.

## Not done / risks
- Text on name boards is small on very large plans until you zoom or search (by design: the overview shows the whole hall).
- On plans with very narrow aisles the booths across the aisle still cover the bottom of the previewed stall.
- The walk stays in the aisles: booths, pillars, stage and amenities block it (0.5 m walk grid, 0.25 m body radius, slides along walls). You cannot step inside a booth.
- While walking, the arrow keys belong to the walk (page scrolling with them is off); text fields and widgets that use arrows themselves keep them.
- PR 4b: `exhibitionRoutes.test.ts` (signed out 401, draft 404, foreign/unknown stalls dropped, order kept, each visitor only sees their own, `/mine`, bad bodies 400, empty list deletes), `mergeRoutes` test.
- PR 5: `sellOut.test.ts` (order, free and other-hall stalls left out, two timed stalls needed, steps, ends on the real hall), live-stalls `takenAt` in `stallHolds.test.ts`; browser check on the 127-stall plan: replay steps and caption, Stop, the downloaded WebM (1280×720, caption bar checked from an extracted frame), phone width, no console errors.
- PR 5 leaves out the time-lapse on the public exhibit page: it would publish when each stall was booked, which is the organizer's business information.
- PR 6: live-leads test in `stallHolds.test.ts` (15/60-minute windows, older leads left out, a lead without a stall counted for the exhibitor's stall, 404 for another organizer, 401 signed out), `pulseLevels` / `busiestStalls` / `quietStalls` tests; browser check with stand-in data: 2D and 3D colouring, lists, switching back to Status, no console errors. Left open after two check rounds: the map is grey (not "loading") until the first scans arrive, and the scale row and the panel word a load failure differently.
- PR 7: `postcard.test.ts` (text wrapping, ellipsis, long words); browser check on the 127-stall plan: dialog states, the downloaded PNG checked by eye (stall in brand colour, walk from the entrance, caption panel), no console errors. The brand colour marks only the bar, as a pale or dark brand colour may not be readable as text.
- PR 4 is split: 4a (this, browser only) and 4b (save the route to the visitor's account and show it with their ticket: new model + endpoints). Splitting keeps the server change small and separately reviewable.
- The route's order: nearest neighbour from the entrance, then 2-opt, over real walking distances on the walk grid; an open path (it ends at the last stop). Stalls no aisle reaches are listed, not walked to.
- The public floor plan response does not carry `exhibitionId` (its TypeScript type says it does), so the visitor map is given the exhibition id by the event page.
- No e2e for the visitor's route yet: the e2e seed has no event page with exhibitors placed on a published plan. Covered by unit tests (route order, storage) and a browser check.
- PRs 4b-7 not started.
