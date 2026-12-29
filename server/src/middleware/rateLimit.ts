import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import type { Request, RequestHandler } from "express";
import { resolveEventPageRequestLimit, resolvePublicRequestLimit, resolveSeatMapRequestLimit } from "../lib/publicRateLimitConfig";

// Phase 22.1 hardening — a shared factory on top of the same
// express-rate-limit dependency routes/auth.ts already uses (no second
// rate-limiting architecture). Keyed by authenticated user id when
// available, not just IP: these routes all run after requireAuth, so an
// attacker cannot bypass a per-account limit by rotating client-side state
// (a new token still carries the same real userId once a real account is
// behind it) — only a genuinely new account or IP gets a fresh bucket.
// Falls back to ipKeyGenerator (IPv6-safe) for the rare case a route using
// this is reached without req.user set.
function keyByUserOrIp(req: Request): string {
  return req.user?.id ?? ipKeyGenerator(req.ip ?? "");
}

/** Mutations that change shared/public state but aren't spam-prone by nature — profile edits, social link CRUD. */
export const profileMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many profile changes. Please try again later." },
});

/** A visitor changing the seat of their own tickets, or ending a booking with friends. */
export const ownSeatRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many seat changes. Please wait a few minutes and try again." },
});

/** Where a ticket's seat is, and the hall to choose another one: each of these reads every seat of the hall. */
export const ownHallRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many requests. Please try again shortly." },
});

/** Who sits in one seat, for the staff at the door. Enough to help people all evening, too little to copy a hall's names. */
export const hallSeatRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "You looked up a lot of seats. Please wait a few minutes and try again." },
});

/** Asking AI help to read a brochure: each one costs money, and the monthly limit is checked separately. */
export const aiDraftRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "You have asked AI help several times. Please wait a few minutes and try again." },
});

/** Questions to the expo assistant. Each one costs money; the daily and monthly limits are checked separately. */
export const assistantRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "You have asked several questions. Please wait a few minutes and try again." },
});

/** An organizer's questions about their own events. They ask several in a row; the daily limit is checked separately. */
export const askEventRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "You have asked several questions. Please wait a few minutes and try again." },
});

/** Image uploads — more expensive per-request (disk I/O, 5MB body) than a plain JSON PUT. */
export const uploadRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many uploads. Please try again later." },
});

/** Follow/unfollow — a visitor toggling this legitimately (double-click, rapid browsing) is common, so the window is short and the cap generous; it's still enough to stop a scripted follow-count inflation attack. */
export const followRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many follow/unfollow requests. Please try again shortly." },
});

/** Finding people by name at the door. The search runs while they type, so there is room for a few searches a person. */
export const ticketLookupRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 900,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many searches. Please wait a few minutes." },
});

/** Badge PDFs: one per check-in at a busy door, plus the odd batch; each batch can be a hundred pages. */
export const badgePdfRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  // Per staff member: several scanners at one door often share a connection.
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many badge downloads. Please wait a moment." },
});

/**
 * Phase 22.4 — public discovery/search (GET /api/public/discover). Always
 * IP-keyed (never keyByUserOrIp): this route runs before any auth
 * middleware and is intended for anonymous browsing, so there is no
 * req.user to key by in the common case. The limit is deliberately
 * generous (debounced typing + pagination clicks from one real visitor can
 * easily be 20-30 requests/minute) — this exists to stop scripted scraping/
 * abuse, not to make normal discovery feel rate-limited.
 */
export const publicReadRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: resolvePublicRequestLimit(),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many public requests. Please try again shortly." },
});

/** Answers from the after-event feedback link: a person answers once or twice, not hundreds of times. */
export const eventFeedbackSubmitRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many answers from this connection. Please try again shortly." },
});

/** Homepage banner clicks are counted anonymously; a visitor clicking a lot is capped instead of inflating the count. */
export const bannerClickRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many requests. Please try again shortly." },
});

/** Looks at hall maps are counted anonymously. Generous, because everyone at a venue may share one address. */
export const mapViewRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many requests. Please try again shortly." },
});

/** Reads of one named event and its hall map, by everyone behind a venue's one address (see publicRateLimitConfig.ts). */
export const eventPageRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: resolveEventPageRequestLimit(),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many people are opening this right now. Please try again in a minute." },
});

/**
 * Which seats are free, asked every few seconds by everyone who is choosing one. The answer comes from memory, so it has a
 * budget of its own: a full hall of buyers behind one address must not use up the one their event pages need.
 */
export const seatStateRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 30_000,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many people are choosing seats right now. Please try again in a minute." },
});

/**
 * The whole hall with every seat: up to 5,000 rows, read fresh for each visitor. Asked once when the seat map opens (the
 * changes come from seatStateRateLimit), so a venue's shared address needs far fewer of these than of page reads.
 */
export const seatMapRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: resolveSeatMapRequestLimit(),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many people are opening the seat map right now. Please try again in a minute." },
});

/** Views and clicks behind the recommendations: sent once by every visitor's event page, so counted apart from search. */
export const interactionRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many requests. Please try again shortly." },
});

export const publicSearchRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: resolvePublicRequestLimit(),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many search requests. Please try again shortly." },
});

/** The longest list that counts as a row of suggestions ("You might also like", the homepage's rails). */
const SUGGESTIONS = 6;
/** What those rows ask for (src/components/events/EventMoreLikeThis.tsx, src/pages/exhibitor/Dashboard.tsx). */
const SUGGESTION_FILTERS = new Set(["categoryId", "eventType", "exhibitorEligible", "sort", "when", "page", "limit"]);

/**
 * The public event list. Its first few events, without a search, are the suggestions under every event page, so they
 * have that page's budget: enough visitors opening an event would otherwise close search to the whole venue. Anything that
 * can walk through the list (more at a time, further pages, a search, other filters such as a moving date) keeps the small budget.
 */
export const eventListRateLimit: RequestHandler = (req, res, next) => {
  const { page, limit, sort, when } = req.query;
  const suggestions =
    Object.keys(req.query).every((name) => SUGGESTION_FILTERS.has(name)) &&
    (page === undefined || page === "1") && (sort === undefined || sort === "soonest") && (when === undefined || when === "upcoming") &&
    typeof limit === "string" && /^[1-9]$/.test(limit) && Number(limit) <= SUGGESTIONS;
  return (suggestions ? eventPageRateLimit : publicSearchRateLimit)(req, res, next);
};

/**
 * Phase 23.1 — the funnel audit found booking creation (POST
 * /api/bookings/tickets) and payment verification (POST
 * /api/payments/:id/verify) had NO rate limiting at all, unlike every other
 * mutation route in this codebase. Both sit directly in front of real
 * inventory (assertTicketTypeHasStock) and a real payment gateway — a
 * scripted flood is exactly the "expensive/payment-sensitive endpoint" the
 * project's own rate-limit convention already exists to protect. Limits are
 * generous enough that a real visitor retrying a failed/pending payment a
 * few times, or a household booking several ticket types back-to-back,
 * never notices them; existing idempotency (Idempotency-Key header,
 * PaymentGatewayDialog's own retry path) is untouched — this only bounds
 * request VOLUME, never request correctness.
 */
/** Public object reads — assets are cacheable but still hit object storage directly; bound scripted retrieval abuse without constraining normal page asset loading. */
export const publicAssetRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many asset requests. Please try again shortly." },
});

/** Financial organizer mutations — bound manual payment/refund state changes and mock refund completion without throttling gateway webhooks. */
/** Platform-admin mutations — bound privileged state changes and reconciliation actions without affecting read-only admin dashboards. */
export const platformAdminMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many platform administration changes. Please wait a few minutes and try again." },
});

export const financialMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many financial changes. Please wait a few minutes and try again." },
});

export const paymentVerifyRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many payment verification attempts. Please wait a few minutes and try again." },
});

/** Phase 23.3 — event save/unsave. Same shape as followRateLimit (a visitor toggling this legitimately is common), kept as its own bucket rather than sharing followRateLimit's instance so a burst of one action never eats into the other's allowance. */
export const saveExhibitionRateLimit = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many save/unsave requests. Please try again shortly." },
});

/** Phase 23.5 — the audit found routes/exhibitions.ts (create/update/delete/duplicate/publish, plus ticket/stall/exhibitor-review sub-routes) had NO rate limiting at all, unlike every other mutation-heavy route file in this codebase. Same shape as profileMutationRateLimit (organizer-authored form saves, not spam-prone by nature, so a short window with a generous cap). */
export const exhibitionMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many exhibition changes. Please wait a few minutes and try again." },
});

/** ETX-EVENT-001C — same shape as exhibitionMutationRateLimit, its own bucket for the new /api/events mutation routes (create/update/archive/restore/module changes) and /api/platform/event-categories admin mutations. */
export const eventMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many event changes. Please wait a few minutes and try again." },
});

/** Public event registration — bounded separately from discovery because each request mutates attendee state and consumes event capacity. */
/** Universal event-ticket QR check-in — scanner endpoints are hit repeatedly during event entry and each accepted request mutates a single-use ticket. Keep the bucket per authenticated scanner user so one device/account cannot flood the endpoint, while allowing normal high-throughput scanning. */
/** Event-native organizer ticket-type CRUD — protects scarce inventory configuration without sharing the high-throughput scanner bucket. */
// Fitting a hall to its plan takes many small steps (move, turn, resize, mark a seat), none of which sells or prices anything.
export const seatMapMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many seat map changes. Please wait a few minutes and try again." },
});

/** Selling at the counter: a queue at a window, one sale after another, by one signed-in person. */
export const counterSaleRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many sales in a short time. Please wait a few minutes and try again." },
});

export const eventTicketMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many event ticket changes. Please wait a few minutes and try again." },
});

export const eventTicketCheckInRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many check-in requests. Please slow down and try again shortly." },
});

export const registrationCreationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many registration attempts. Please wait a few minutes and try again." },
});

/** Organizer floor-plan editing/publishing — bounds repeated layout mutations and publish attempts without affecting read-only maps. */
export const floorPlanMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many floor plan changes. Please wait a few minutes and try again." },
});

/** Dashboard and widget edits — a user rearranging a dashboard legitimately sends bursts, so the cap is generous; it stops scripted writes without getting in the way of editing. */
export const dashboardMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many dashboard changes. Please wait a few minutes and try again." },
});

/** Event-native ticket reservations consume scarce inventory; keep this separate from payment/order limits. */
export const eventTicketReservationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many ticket reservation attempts. Please wait a few minutes and try again." },
});

/** Event-native reservation cancellation is a state mutation. It is intentionally a separate bucket so cancellation bursts cannot consume inventory-creation allowance and vice versa. */
export const eventTicketReservationCancelRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many reservation cancellation requests. Please wait a few minutes and try again." },
});

/** Event-native order creation creates a payment intent/gateway order and is therefore more expensive than ordinary authenticated reads. */
export const eventTicketOrderRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many ticket order attempts. Please wait a few minutes and try again." },
});

/** Lead capture and CRM mutations — bounds repeated writes without blocking normal exhibitor workflows. */
export const leadMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many lead changes. Please wait a few minutes and try again." },
});

/** QR resolution is scanner-driven; allow high-throughput scanning while bounding scripted abuse. */
export const leadQrResolveRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many QR lead-resolution requests. Please slow down and try again shortly." },
});

/** Document deletion is an authenticated destructive mutation and gets its own bucket. */
export const documentDeleteRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many document deletion requests. Please wait a few minutes and try again." },
})

/** Private document downloads read sensitive local/S3 objects; bound per-user storage and egress abuse. */
export const privateDocumentDownloadRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many private document downloads. Please try again later." },
});


/** Organizer team membership mutations — bounds invite/role/status/delete churn without affecting roster reads. */
export const organizerMemberMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many organizer member changes. Please wait a few minutes and try again." },
});

/** Exhibitor team membership mutations — bounds invite/role/status/delete churn without affecting roster reads. */
export const exhibitorMemberMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many exhibitor member changes. Please wait a few minutes and try again." },
});

/** Exhibitor application mutations — bounds repeated application/cancellation writes without throttling reads. */
export const exhibitorParticipationMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many participation changes. Please wait a few minutes and try again." },
});

/** Stall selection is scarce inventory; keep its own bucket separate from applications and payments. */
export const exhibitorStallReservationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many stall reservation attempts. Please wait a few minutes and try again." },
});

/** Exhibitor stall payment initiation creates gateway orders; bound retries without throttling verified webhooks. */
export const exhibitorPaymentMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many payment attempts. Please wait a few minutes and try again." },
});

/** Auth session revocation — bounds repeated logout/logout-all calls without throttling login/signup attempts. */
export const authSessionMutationRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many session changes. Please try again later." },
});


/**
 * Password change — keyed on the signed-in user (not IP, so it no longer
 * shares the login bucket and a few mistyped logins can't block it) and
 * counting only failed attempts, so it bounds guessing of the current
 * password without penalising a successful change.
 */
export const passwordChangeRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many password attempts. Please try again later." },
});


/** Anonymous contact-form messages — generous enough for a real person retrying, tight enough to stop spam floods. */
export const contactRequestRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many messages. Please try again later or email support@exhibittix.com." },
});

/** Anonymous organizer demo requests — protects the public sales funnel from spam while allowing legitimate retries. */
export const organizerDemoRequestRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many demo requests. Please try again later." },
});

/** DPDP data export / erasure requests — a person rarely needs more than a few per hour. */
export const dataRequestRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many data requests. Please try again later." },
});

/** Anonymous newsletter sign-ups: a few per IP per hour, counted separately from the early-access form. */
export const newsletterRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many sign-up attempts. Please try again later." },
});

/** Anonymous pre-launch waitlist signups: a few per IP per hour is plenty for a real person. */
export const earlyAccessRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ""),
  message: { error: "Too many sign-up attempts. Please try again later." },
});

/** Ticket PDF downloads: each one renders a document, so cap them per account. */
export const ticketPdfRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many ticket downloads. Please try again in a few minutes." },
});

/** Expo Pass settings, offers and invites: a handful of changes by one person. */
export const expoPassWriteRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many changes. Please wait a few minutes and try again." },
});

/** Collecting stamps and giving out offers. Per person, because a whole hall shares one connection. */
export const expoPassStampRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many scans. Please wait a minute and try again." },
});

/** Looking where they are in a waiting line. The page asks every 5 to 30 seconds, for two or three open tabs. */
export const saleLineRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many requests. You keep your place in the line. Please wait a minute." },
});

/** An organizer changing how a busy sale runs. */
export const saleLineSettingsRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many changes. Please wait a few minutes and try again." },
});

/** A badge desk works without a login; every desk of an event can share one connection. */
export const badgeDeskRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: "BUSY", message: "Too many people at once. Please wait a moment and scan again." } },
});

/** An organizer adding and removing badge desks. */
export const badgeDeskSettingsRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many changes. Please wait a few minutes and try again." },
});

/** Stall orders: reading a price list or an order. A hall shares one connection and an order page looks every few seconds. */
export const stallShopViewRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many visitors at once. Please wait a moment and try again." },
});

export const stallOrderRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many orders at once. Please wait a minute and try again." },
});

/** Stall staff working through their orders on a busy day. */
export const stallShopWriteRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many changes. Please wait a minute and try again." },
});

/** A visitor writing notes and adding photos while walking through the hall. */
export const expoRecordRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 150,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many changes. Please wait a few minutes and try again." },
});

/** Every photo of the record is its own request. */
export const expoRecordPhotoRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 900,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: keyByUserOrIp,
  message: { error: "Too many photos at once. Please wait a few minutes and try again." },
});
