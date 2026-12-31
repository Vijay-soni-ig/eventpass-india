# A1 Security Endpoint Inventory

**Audit baseline:** current main at the start of the A1 full route-level audit.

This inventory is derived from server/src/app.ts. It lists every mounted API prefix plus direct health/webhook endpoints. Multiple routers intentionally share /api/events, /api/exhibitions, and /api/public.

## Mounted API prefixes

| Prefix | Route family / trust boundary |
|---|---|
| /api/storage | Storage access; public/private object policy |
| /api/support/customer | Authenticated organizer/exhibitor tenant support; requester identity and internal-note redaction |
| /api/auth | Authentication/account identity |
| /api/onboarding | Authenticated onboarding |
| /api/registrations | Visitor registration/ownership |
| /api/organizer/registrations | Organizer tenant |
| /api/organizer/whatsapp-campaigns | Organizer WhatsApp campaign tenant |
| /api/whatsapp | Authenticated WhatsApp consent ownership |
| /api/webhooks/whatsapp | Meta WhatsApp webhook signature boundary |
| /api/organizer/event-tickets | Organizer event/ticket inventory |
| /api/organizer/saved-halls | Organizer halls kept for later events: reached through one of the organizer's events (`ticketType:manage`, ticketing module); a hall of another organizer is a 404; mutations rate-limited and audited |
| /api/organizer/website-embed | Websites that may show an organizer's events in a frame: reached through one of the organizer's events (`event:update`); another organizer's event is a 404; at most 10 host names, rate-limited and audited |
| /api/organizer/ai | AI help for organizers (`exhibition:create`): off until a super admin sets a monthly rupee limit and the server has a key; the limit is held before each request, 15 brochures a day per organizer, rate-limited and audited; the brochure is sent to the AI service and never stored. `/ask` (`event:view`): the question goes to the AI service, which picks a report from a fixed list; the numbers are read here, each report with its own page's permission (`payment:view` for money, `lead:analytics` for leads), 60 questions a day per organizer |
| /api/assistant | Expo assistant: `GET` says only whether it is on; `POST` needs an account. Questions (300 letters) are read by the AI service into choices from a fixed list and never stored; the searches read public events, listings, free stalls and confirmed exhibitors only. 30 questions a day per person, rate-limited, and at most 60% of the monthly AI limit |
| /embed | Public tickets and stall map for an organizer's own website: published public events only, no login, form or payment; `frame-ancestors` names only that organizer's approved websites |
| /api/organizer/counter-sales | Tickets sold or given at the counter: selling needs `ticket:sell`, someone without `payment:view` sees only their own sales, undoing after 30 minutes or for someone else needs `payment:manage`; another organizer's event or sale is a 404; mutations rate-limited, idempotent and audited |
| /api/organizer/event-promo-codes | Organizer event promo codes |
| /api/organizer/event-feedback | Organizer after-event feedback (ratings, comments, CSV, request on/off, public rating on/off) |
| /api/organizer/event-series | Organizer event series (repeat an exhibition on new dates; list, rename and remove dates) |
| /api/seat-groups | Seats kept for friends: starting, listing and ending need the starter's own account; reading needs the random 144-bit link and gives first names to signed-in people only; rate-limited and audited |
| /api/event-interests | Visitor "I'm interested" on a public event (own rows only) |
| /api/exhibition-routes | Visitor "My route" through a public exhibition's halls (own route only) |
| /api/organizer/event-checkout-questions | Organizer checkout questions and buyers' answers |
| /api/event-ticket-reservations | Visitor reservation ownership |
| /api/event-ticket-orders | Visitor order ownership |
| /api/event-tickets | Organizer issued-ticket inventory |
| /api/refund-requests | Visitor and exhibitor refund requests (own tickets or stalls only; the organizer decides under /api/organizer/payments) |
| /api/event-ticket-waitlist | Signed-in visitor joins or leaves the waitlist of a sold-out ticket type (own entries only) |
| /api/my-event-feedback | Signed-in visitor rates an event they went to, on its page, after it ends (own answer only) |
| /api/event-feedback-reports | Signed-in visitor reports a comment shown on a public event page; queued for the platform team (super admin keeps or removes it under /api/platform/comment-reports) |
| /api/event-sale-alerts | Signed-in visitor turns "Notify me when sales open" on or off for an event (own alerts only) |
| /api/event-reports | Signed-in visitor reports a published event; creates a Super Admin support ticket (one open report per person and event) |
| /api/event-messages | Organizer note to the ticket holders and confirmed registrations of their own event (needs event:update; no links, 3 per event per 24 hours, audited) |
| /api/event-ticket-check-ins | Scanner permission + event ownership |
| /api/organizer/event-analytics | Organizer event ownership |
| /api/personalization | Visitor personalization and recommendation profile |
| /api/business | Exhibitor business tenant |
| /api/organizer-members | Organizer tenant membership |
| /api/exhibitor-members | Exhibitor business membership |
| /api/team-invitations | Secure team invitation preview and acceptance |
| /api/exhibitions | Organizer-owned Exhibition compatibility module |
| /api/events | Organizer-owned canonical Event, venue allocation, and event modules |
| /api/event-categories | Canonical category reads |
| /api/platform/event-reviews | Super-admin queue: approve or reject an event waiting for pre-live review |
| /api/platform/money | Super-admin money problems: disputes, stuck payments, mismatches, refund requests; admin refunds |
| /api/platform/admins | Super-admin only: team list, grant with role (super_admin/support/finance), change role, remove, reset 2FA (password re-entry and reason required) |
| /api/platform/events | Super-admin list of every event of any type; hold, release, cancel |
| /api/platform/broadcasts | Super-admin announcements to all organizers or exhibitors (3 per audience per day) |
| /api/platform/notification-log | Super-admin read-only delivery log of notifications |
| /api/platform/venues | Super-admin read-only list of all organizers' venues |
| /api/platform/site-pages | Super-admin editor for the legal page text (terms, privacy, refund policy) with revisions |
| /api/platform/lookup | Super-admin read-only search for a person, ticket, order or payment |
| /api/platform/event-categories | Super-admin category management |
| /api/event-languages | Organizer reads of the active event languages |
| /api/platform/event-languages | Super-admin event language management |
| /api/event-formats | Organizer reads of the active event formats |
| /api/platform/event-formats | Super-admin event format management |
| /api/platform/expo-calendar | Admin list of expos not run on ExhibitTix (the public expo calendar): added as drafts, archived instead of deleted, audited |
| /api/platform/cities | Super-admin city catalogue management |
| /api/platform/homepage-banners | Super-admin review of homepage banner requests (approve, which holds the position and asks the organizer to pay, or waive the fee with a recorded reason; pause; reject), the per-position rate card, and full refunds of paid banners. An approved banner is public only inside its window, once paid (or fee-waived), and while its event is public |
| /api/platform/featured-listings | Admin list of paid Featured listings (filter by status and type, paged; staff roles can read, only a super admin can refund) and full refunds (mock refund completion only on the mock provider) |
| /api/bookings | Organizer booking ownership + buyer ownership |
| /api/exhibitor/participations | Exhibition-backed exhibitor participation ownership; `/:id/booth-design` (read with view, send and remove with manage; public only after the organizer approves it under `/api/exhibitions/:id/booth-designs`) |
| /api/event-exhibitor-participations | Standalone Event exhibitor application, review, withdrawal, and business tenant boundary |
| /api/exhibitor/scanner | Exhibitor scanner/event boundary |
| /api/organizer/payments | Organizer financial ownership |
| /api/organizer/payment-account | Organizer-owned Razorpay account: view with payment:view, change owner-only (paymentAccount:manage); organizer id checked against caller membership; secrets write-only and encrypted |
| /api/organizer/payouts | Managed payments, organizer side: view balance and payouts with payment:view; choose collection mode, save the bank account, request or cancel a payout owner-only (paymentAccount:manage); organizer id checked against the caller's own organizers; bank account number encrypted and never returned in full; requireAuth, requireOrganizerAccess, financialMutationRateLimit on changes |
| /api/payments | Authenticated buyer payment ownership |
| /api/documents | Exhibitor-business private documents |
| /api/organizer/leads | Organizer lead ownership |
| /api/event-leads/capture-contexts | Event/exhibitor participation ownership |
| /api/event-leads | Exhibitor lead ownership |
| /api/organizer/analytics | Organizer analytics ownership |
| /api/dashboards | Authenticated platform/organizer/exhibitor dashboard configuration and ownership boundary |
| /api/organizer/subscription | Organizer subscription ownership; `GET /:organizerId/plans` needs payment:view for that organizer; `POST /:organizerId/purchase` is owner-only (plan:purchase), body names the plan only, price computed server-side, plan switches only after verified payment; `POST /:organizerId/referral` owner-only, once, never own code, only before the first paid plan; `GET /:organizerId/limit-offer` is for active members of that organizer (dashboard:view), prices only for people who can buy (plan:purchase), another organizer's event is a 404; `GET /:organizerId/add-ons` needs payment:view; `POST /:organizerId/add-ons` is owner-only (plan:purchase), body names kind/packs/eventId only (event must be the organizer's own upcoming event), price and caps computed server-side under the organizer lock, counts only after verified payment |
| /api/organizer/profile | Organizer profile ownership |
| /api/organizer/gallery | Organizer media ownership |
| /api/organizer/promotions | Organizer homepage banner bookings: scoped to organizers the caller has `event:update` on (another organizer's event is a 404); upload rate-limited; the price is computed on the server from the rate card (the browser only names the position, city and days); paying needs the owner (`plan:purchase`), is financially rate-limited, opens the payment on the platform gateway account and goes live only after the signed payment confirmation; withdrawing a paid banner before it starts refunds it in full |
| /api/organizer/featured | Organizer paid Featured listing: scoped to organizers the caller has `event:view` on for reading; buying needs the owner (`plan:purchase`), is financially rate-limited, the browser names only the event and a pack (the price comes from the server pack list), one live listing per event, opens the payment on the platform gateway account and goes live only after the signed payment confirmation |
| /api/exhibitor/featured | Exhibitor paid Featured spot in the public directory: scoped to businesses the caller can manage (`exhibitorBusiness:manage`; another business is a 404), financially rate-limited, the browser names only a pack (the price comes from the server pack list), the business must already be listed, verified and not suspended, one live listing per business, payment on the platform gateway account, live only after the signed payment confirmation |
| /api/organizers | Public organizer/follow relationship |
| /api/exhibitor-follows | Signed-in person follows a listed exhibitor (own rows only) |
| /api/organizer/expo-pass | Expo Pass of one of the organizer's events (`event:view` to read, `event:update` to change, read under the organizer lock); another organizer's event is a 404; rate-limited and audited |
| /api/exhibitor/expo-pass | A confirmed exhibitor's QR sign and offers (`exhibitorBusiness:manage` to change, `lead:capture` to scan and give out); counts only, never who collected; giving out needs a checked-in ticket and happens once per visitor under a row lock |
| /api/stall-shop | A stall's price list and ordering without a login: the secret on the stall's QR sign opens one stall's list on the days of the event, and an order's own long id opens that order only; prices come from the server, sending twice gives one order, and nothing here can mark an order as paid; rate-limited |
| /api/exhibitor/stall-shop | A confirmed exhibitor's price list, UPI ID and orders (`exhibitorBusiness:manage` to change, `lead:capture` to see and work through orders); own companies only; orders move only from the state the staff member saw; UPI ID and order changes are audited |
| /api/my-expo | The signed-in visitor's own record of an event they have a ticket for: stalls, notes and private photos (own rows only, photos only through a check of the owner), removable one by one or all at once; rate-limited |
| /api/badge-desk | A self-service badge screen without a login: the secret in its link (kept as a hash, removable by the organizer) names one event; it only prints the badge of a valid ticket of that event whose QR code is scanned, once per ticket, and stops after the last day; rate-limited |
| /api/organizer/badge-desks | The badge desks of one of the organizer's events (`scanner:use` to read, `event:update` to add or remove, under the organizer lock); the link is given once; rate-limited and audited |
| /api/organizer/sale-line | How a busy sale of one of the organizer's events runs (`event:view` to read, `event:update` to change, read under the organizer lock); counts only, never who waits; rate-limited and audited |
| /api/app-version | Public and read-only: the oldest phone app version this server accepts and the store link, both from server settings; no personal data |
| /api/sale-line | The signed-in person's own place in a waiting line; a stall line only for a company they manage; the server gives the places and the ticket and stall routes check the turn themselves |
| /api/expo-pass | The signed-in visitor's own pass, stamps and invite (own rows only); a stamp needs a checked-in ticket, a day of the event and the secret code on the stall's sign |
| /api/saved-exhibitions | Visitor-owned saved state |
| /api/notifications | User-owned notification state |
| /api/platform | Super-admin platform boundary |
| /api/public | Deliberately public event/discovery operations |
| /api/platform/early-access | Super Admin only list of pre-launch waitlist signups (the public signup is POST /api/public/early-access: anonymous, IP rate limited, honeypot, uniform response) |
| /api/platform/newsletter | Super Admin only list of email sign-ups for guides and updates, with a per-person unsubscribe link (the public sign-up is POST /api/public/newsletter: anonymous, IP rate limited, honeypot, uniform response, consent box required; POST /api/public/newsletter/unsubscribe is authorised by an HMAC-signed token naming one address; "Your weekend plan" on the home page is POST /api/public/weekend-plan: same limits, nothing is sent until the address is confirmed with POST /api/public/weekend-plan/confirm, and POST /api/public/weekend-plan/stop ends it, both by the signed token) |
| /api/public/locations | Public read-only country, state and city lists for location dropdowns (in-memory data, validated codes, rate limited, cacheable) |
| /api/public/exhibitor-directory | Public read-only exhibitor directory (GET /exhibitor-directory and /:id, rate limited): lists only businesses whose owner opted in, with verified KYC and not suspended; returns brand fields only (name, logo, website, type, tagline, city, what they exhibit) plus upcoming public events, never address, tax, bank or owner details |
| /api/pricing | Public/platform pricing reads |
| /api/venues | Organizer-owned reusable venue infrastructure |
| /api/venue-zones | Organizer-owned reusable venue zone infrastructure |
| /api/venue-spaces | Organizer-owned reusable venue room/space infrastructure |
| /api/venue-capacity | Organizer-owned reusable venue space capacity rules |
| /api/venue-entrances | Organizer-owned reusable venue entrance/access-point infrastructure |
| /api/venue-parking | Organizer-owned reusable venue parking infrastructure |
| /api/venue-facilities | Organizer-owned reusable venue facility infrastructure |
| /api/venue-seating | Organizer-owned reusable venue seating infrastructure |
| /api/venue-availability-maintenance | Organizer-owned reusable venue availability and maintenance scheduling |
| /api/venue-maps | Organizer-owned reusable interactive venue maps |
| /api/health | Public liveness endpoint |
| /api/health/ready | Public readiness endpoint |
| /api/webhooks/payouts | RazorpayX payout result webhook; HMAC signature with RAZORPAYX_WEBHOOK_SECRET on the raw body, 404 when RazorpayX is not configured, events applied idempotently and only to payouts sent through RazorpayX |
| /api/webhooks/payments | Provider webhook signature/idempotency boundary; /:provider/accounts/:accountId verifies with that account's own secret and only moves payments opened on that account |

## Reconciliation rule

The repository test server/tests/a1RouteInventory.test.ts parses server/src/app.ts and asserts that every mounted /api prefix is present in this document. This prevents future route-surface drift.

## Security verification rule

For every route family, A1 reviews:

1. authentication;
2. RBAC/permission boundary;
3. tenant/owner scoping;
4. mutation rate limiting;
5. input validation;
6. sensitive-data exposure;
7. financial/inventory idempotency and concurrency;
8. security-sensitive audit logging;
9. unauthorized/cross-tenant 4xx behavior;
10. high-risk regression coverage.

Repository evidence and deployment-level evidence are kept separate.
