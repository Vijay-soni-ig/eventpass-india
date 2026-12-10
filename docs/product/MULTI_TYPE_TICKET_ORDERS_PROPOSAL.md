# Proposal: several ticket types in one order

Status: **approved (2026-12-11) with the recommended answers below**. It is being built in three PRs.

## What visitors get

Today a visitor can buy only one ticket type per checkout. Someone who wants 2 *Adult* tickets and 1 *Student* ticket has to check out and pay twice.

After this change, the checkout lists every ticket type with its own − / + count. The visitor picks the mix they want and pays once. They get one confirmation and one payment, and every ticket still has its own QR code.

## Decisions for you

I recommend the first answer to each question. The rest of this document assumes those answers.

| # | Question | Recommendation | Alternative |
|---|---|---|---|
| 1 | Refunds for a mixed order | **Whole order only.** This is today's rule: event tickets are refunded in full or not at all. | Refund single tickets. This needs refunds that cover part of a payment, which the code deliberately blocks today. Do it later, as its own piece of work. |
| 2 | One type has too few tickets left when the visitor presses Continue | **Hold nothing**, and say which type is short ("Only 1 Student ticket left"). | Hold what is available. This would charge for a basket the visitor never chose. |
| 3 | Name on the tickets | **The buyer's name on every ticket**, as today. | Ask for each attendee's name. That adds a form step and changes check-in and lead capture. Do it later. |
| 4 | Exhibition visit date | **One date for the whole order.** | A date for each ticket type. |
| 5 | Limits | **Each type keeps its own "max per order" and "max per attendee"**, plus today's 100-ticket ceiling across the whole order. | Add a separate limit for the whole order, set by the organizer. |
| 6 | Registered-attendee purchase (`?registration=`) | **Stays one ticket**, as today. | — |

## How it works today (from the code)

- `EventTicketReservation` holds **one** `eventTicketTypeId` and a `quantity`. It also carries the buyer's details, the visit date and the 10-minute `expiresAt` hold.
- `EventTicketOrder.reservationId` is `@unique`, so each order has exactly one reservation. The order copies that reservation's `quantity` and `unitPrice` and has one `Payment`.
- Stock counting (`lib/ticketInventory.ts`) counts paid stock as `o.quantity`, reached through `o.reservationId`. Several other places get an order's ticket type the same way, through `order → reservation → eventTicketTypeId`:
  - `analyticsService.ts` (5 queries)
  - `eventTicketsIssued.ts` (2 queries)
  - `eventTickets.ts` (sold-count checks before a type is edited)
  - `eventTicketIssuance.ts` (creates the tickets)
  - `paymentService.ts` (the payment confirmation that turns a hold into a sale)
  - `organizerRegistrations.ts`
  - the `maxPerAttendee` check in `eventTicketReservations.ts`
- Refunds (`refundService.ts`): a full refund is required for event ticket orders, and an order with a checked-in ticket cannot be refunded.
- Event cancellation (`eventCancellation.ts`) refunds whole payments.
- Fees and GST are calculated once on the order's subtotal (`calculatePricing(unitPrice × quantity)`).
- Ticket orders have no invoice. Only exhibitor bookings have one (`exhibitorInvoice.ts`).

## Proposed design

### Data: an order covers one reservation per ticket type

A reservation stays "this many tickets of one type, held for 10 minutes". An order gains the ability to cover **several reservations**. All of them are created together, share one hold timer and are paid by one payment.

- Add `EventTicketReservation.orderId` (nullable foreign key to `EventTicketOrder`) and index it.
- Backfill `orderId` from each existing order's `reservationId`.
- `EventTicketOrder.reservationId`:
  - becomes nullable, and new orders leave it unset;
  - is dropped in a later release, once nothing reads it.
- `EventTicketOrder.quantity` and `subtotal` become totals across the order.
- `EventTicketOrder.unitPrice` becomes nullable, because a mixed order has no single price. Price per type stays on each reservation, which already stores `unitPrice`.

I chose this over a new "order lines" table. Everything that asks "which type, how many, at what price" already reads it from the reservation, so those questions keep their answers. What changes is how a reservation is reached from its order: `r."orderId" = o."id"` instead of `o."reservationId" = r."id"`. Paid quantity also has to come from the reservation (`SUM(r."quantity")`), because `o.quantity` would now mix types.

### Server

1. **New** `POST /api/event-ticket-orders/checkout` with body `{ lines: [{ eventTicketTypeId, quantity }], attendee, visitDate? }` and an `Idempotency-Key` header. In one transaction it:
   - locks the event, then each ticket type **in id order**, so two baskets cannot deadlock;
   - checks every line with the same rules as today: sale window, max per order, max per attendee, stock left, and the exhibition plan limit;
   - creates one reservation per line, all with the same `expiresAt`;
   - creates the order and payment, with fees and GST calculated on the combined subtotal.

   The response has the same shape as today's order response, so the payment dialog is unchanged.
2. **Payment confirmation** (`paymentService.ts`):
   - locks every reservation of the order;
   - if any of them expired or was released, sends the payment to the existing refund path, so the order is all-or-nothing;
   - otherwise marks all of them converted and issues tickets for each.
3. **Ticket issuance** (`eventTicketIssuance.ts`) loops over the order's reservations and creates `quantity` tickets of each type. It stays safe to run twice for the same order.
4. **Releasing a hold** (a cancel, expiry, or a failed gateway order) releases every reservation of the order together.
5. **Exhibition visitor limit** (`entitlementService.ts`): an order waiting for payment is no longer counted twice, once as the order and once as its hold. A mixed basket counts as **one purchase**. The limit still counts purchases, not tickets, because the plan usage screens count it that way (`getOrganizerEntitlement`, the platform subscriptions list). Changing the unit would make the limit disagree with what organizers see. *(Changed while building: an earlier draft said "count tickets".)*
6. **Keep the existing two-step endpoints** (`/event-ticket-reservations` then `/event-ticket-orders`) working for one type, for the registered-attendee path. They can be moved onto the new endpoint later.

### Screens

- **Checkout:** a − / + stepper on every ticket type instead of a single choice, and a summary with one line per type plus fees and total.
  - A link with `?ticket=` still pre-fills that type with 1.
  - The hold countdown, guest email check and payment dialog are unchanged.
- **Order confirmation and My tickets:** the order shows its lines ("2 × Adult, 1 × Student"). Tickets are grouped by type, and each still shows its own QR code.
- **Organizer Payments and Orders:** the order row shows its lines. Revenue for each type comes from the reservations, so the type filter on the dashboard is no longer approximate.

## How it ships

| PR | What | Visible change |
|---|---|---|
| 1 | Add `orderId`, backfill it, and switch every read listed above to `r.orderId`. Stock and analytics now count from reservations. | None. CI and the existing tests should show identical numbers. |
| 2 | Checkout endpoint; payment confirmation, issuance and release over many reservations; the visitor-limit fix. Server tests for: a mixed basket; one type sold out (nothing held); payment arriving after the hold expired (refunded); a repeated request; two baskets racing for the last ticket. | None yet: the endpoint exists but no screen uses it. |
| 3 | Checkout, confirmation, My tickets and organizer screens, with an e2e test that buys 2 types in one payment. | Mixed orders go live. |

A later release drops `EventTicketOrder.reservationId`.

## Risks

- **Overselling:** the stock count must not double-count, or skip, a basket while it is being paid. This is the same risk the current single SQL statement in `ticketInventory.ts` guards against. It stays one statement and gets a race test in PR 2.
- **Deadlocks:** two baskets locking the same types in different orders could deadlock. Locking in id order prevents this.
- **Old data:** existing orders become orders with a single reservation through the backfill. PR 1 is where any mismatch would show, before anything visitors see changes.

## Not included

- Refunding single tickets
- A name for each attendee
- Invoices for ticket orders
- Mixing tickets from different events in one cart
