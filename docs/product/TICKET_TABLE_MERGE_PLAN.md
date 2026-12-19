# One ticket system: moving exhibition bookings onto Event checkout

Status: planned 2026-12-19, owner approved starting it. Work happens as separate PRs, each with full CI.

## Why
Visitor tickets live in two places. Exhibition tickets bought before the Event checkout existed are rows in
`ticket_bookings` (one row per order, one QR for the whole group). Every ticket since then is an
`event_ticket_orders` order with one `event_tickets` row per person. Nothing writes `ticket_bookings` any more, but
37 server files still read it next to the new tables, and about 48 files carry "legacy/UNION" code. Most "numbers
don't match" bugs fixed in December (#1258, #1286, #1322-#1328, #1332, #1362) were a screen that forgot one side.

Nothing is deployed, so the old table holds only seed and test rows (17 in the dev database, 3 of them groups of up
to 4). No customer money record is being moved.

## What a booking becomes
For each `ticket_bookings` row on an exhibition with a linked Event:

| Old | New |
|---|---|
| booking | one `event_ticket_orders` row on the linked Event, same buyer, amounts, status and created date |
| booking's payment | the same `payments` row, linked to the order; a booking with no payment gets a provider `free` payment |
| ticket type | its mirrored `event_ticket_types` row (`legacyTicketTypeId`), created if missing |
| visit date | an `event_ticket_reservations` row (status CONVERTED) carrying the visit date and quantity |
| quantity N | N `event_tickets`, each with its own code; status from payment and check-in (paid → ACTIVE/USED, refunded → REFUNDED, cancelled/failed → CANCELLED) |
| booking `qrCode` | kept as `legacy_qr_code` on the group's first ticket, so a QR already emailed still opens the door and checks the whole group in |
| `check_ins` rows | `event_ticket_check_ins` rows on that ticket (scanner unknown → the event owner, method MANUAL) |
| `leads.ticketBookingId` | cleared; the visitor's name, email and phone are copied onto the lead when it had none |
| the booking itself | moved whole (row, door scans, leads' old contact fields) to `legacy_ticket_booking_archive`, then deleted |

Decisions:
- A booking with no buyer account is matched to an account by attendee email; with no match it is reported and left
  out (none exist outside test fixtures).
- The conversion is a TypeScript script (`server/scripts/convertLegacyTicketBookings.ts`), because ticket QR
  tokens are signed with the server secret and plain SQL cannot make them. It is idempotent (a booking already
  converted is skipped by `event_ticket_orders.legacy_ticket_booking_id`), checks each booking before it commits (orders, tickets,
  booked amount, checked-in tickets, door scans read back from the new rows must equal the booking) and prints the
  totals before and after.
- Unpaid and failed checkouts become orders without tickets, as in the Event checkout.
- A checked-in group: every ticket is marked used, and each old door scan is copied onto every ticket of the group.

## Why move instead of copy
Screens still add old bookings to new tickets. If a converted booking stayed in `ticket_bookings`, every such screen
would count it twice, and its payment would belong to both a booking and an order (a cancelled event would refund
it twice). Moving the booking to the archive means the old code paths simply stop seeing it, so the script can run
before any screen is changed, and each later PR only deletes code that no longer has data.

Undo (`--undo`) puts every archived row back byte-for-byte (checked with an md5 over all rows of `ticket_bookings`
and `check_ins` before and after on a copy of a CI-seeded database) and removes what the conversion created.

## PRs

1. Schema + script (done): `legacy_ticket_booking_id` on orders, `legacy_qr_code` on tickets,
   `server/src/lib/legacyTicketConversion.ts`, `npm run tickets:convert-legacy [-- --dry-run | --undo]`,
   `server/tests/legacyTicketConversion.test.ts` (free, paid group, refunded, unpaid, lost scanner, re-run, undo).
2. Readers, in parts:
   - Door check-in accepts an old QR (`legacy_qr_code`) on the Event check-in (done).
   - Server tests build exhibition visitor tickets as converted orders (`tests/helpers/exhibitionTicketOrder.ts`); the
     conversion links an exhibition that has no event yet (done).
   - The seed converts its own bookings, so every database built from it has none (done).
   - The old ticket routes go: `/api/bookings/tickets*`, `/api/exhibitor/scanner*`, the unpaid-booking expiry job, the
     exhibitor door scanner page (its menu entry opens visitor lead capture), the offline scan queue and the old ticket
     page (an old `/my-tickets/<booking id>` link opens the converted ticket through
     `GET /api/event-tickets/from-booking/:id`). Leftover bookings convert when the API starts (done, #1475).
   - Payments, refunds, analytics, dashboards, visitors, check-in lookup, messages and exports read Event tables only
     (done, #1476).
3. Drop: test helpers stop creating old bookings, `ticket_bookings` and `check_ins` are dropped after the script has
   run everywhere.
4. Leads: `leads` and `event_leads` become one table the same way (done). `server/src/lib/legacyLeadConversion.ts`
   moves each old lead into `event_leads` (an existing Event lead for the same visitor ticket absorbs it: notes become an
   interaction, the follow-up date a follow-up task) and archives it whole in `legacy_lead_archive`; the API runs it
   at start after the ticket conversion. `/api/leads` and the organizer's old-lead routes are gone; exhibitor and
   organizer screens, analytics and dashboards read Event leads only. `undoLegacyLeadConversion` puts them back exactly.
   Step 3 then also drops `leads` and the archive tables.

Rollback: `npm run tickets:convert-legacy -- --undo` restores the old rows exactly until step 3 drops the archive.
Step 3 is the only one that removes data, and it waits until the conversion has run on every environment.
