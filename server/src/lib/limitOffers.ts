import { Prisma, type AddOnKind } from "@prisma/client";
import { prisma } from "./prisma";
import { MAX_PACKS_PER_PURCHASE, quoteAddOns } from "./addOns";
import { countEventAttendees, eventAttendeeLimit, getOrganizerEntitlement, planAllowsExhibitions, type EntitlementUsage } from "./entitlementService";
import { organizerCan } from "./permissions";
import { quotePlans, type PlanQuote } from "./planPurchase";

/**
 * What to offer an organizer whose plan is full, at the place where they were stopped: the smallest add-on and the
 * cheapest plan that would let the thing they were doing go through. Read-only; buying still goes through
 * startAddOnPurchase()/startPlanPurchase(), which check everything again under a lock.
 */

export const LIMIT_RESOURCES = ["exhibition", "exhibitor", "visitor", "stall", "team_member"] as const;
export type LimitResource = (typeof LIMIT_RESOURCES)[number];

const ADD_ON_FOR: Record<LimitResource, AddOnKind> = { exhibition: "ANNUAL_EVENT", exhibitor: "STALLS", stall: "STALLS", visitor: "ATTENDEES", team_member: "SEAT" };

/** From this share of a limit up, the organizer is told it is running out. */
export const NEARLY_FULL_PERCENT = 80;

type PlanLimits = { eventLimit: number | null; attendeePerEventLimit: number | null; visitorLimit: number | null; exhibitorLimit: number | null; stallLimit: number | null; teamMemberLimit: number | null };

export interface LimitOffer {
  resource: LimitResource;
  currentUsage: number;
  limit: number | null;
  planName: string;
  event: { id: string; title: string } | null;
  canPurchase: boolean;
  /** Who can buy, by name, when this person can't. */
  askNames: string[];
  addOn: { kind: AddOnKind; packs: number; quantity: number; amount: number; validUntil: Date | null } | null;
  plan: (Pick<PlanQuote, "code" | "name" | "amount" | "listPrice" | "offerCode"> & PlanLimits) | null;
}

export async function limitOffer(params: { organizerId: string; resource: LimitResource; needed?: number; eventId?: string | null; needsStalls?: boolean; canPurchase: boolean }, now = new Date()): Promise<LimitOffer | null> {
  const { organizerId, resource, canPurchase } = params;
  const entitlement = await getOrganizerEntitlement(organizerId);
  const event = resource === "visitor" && params.eventId
    ? await prisma.event.findFirst({ where: { id: params.eventId, organizerId }, select: { id: true, title: true } })
    : null;
  if (resource === "visitor" && params.eventId && !event) return null;

  // A sold-out plan stops an event at its own attendee limit; the organizer-wide visitor count is a separate, larger one.
  const orgUsage = entitlement.usage.find((u) => u.resource === resource)!;
  let usage: { currentUsage: number; limit: number | null } = orgUsage;
  let perEvent = false;
  if (event) {
    const { limit } = await eventAttendeeLimit(prisma, organizerId, event.id, now);
    const current = await countEventAttendees(prisma, event.id, now);
    const orgFull = orgUsage.limit !== null && orgUsage.currentUsage >= orgUsage.limit;
    if (!orgFull) {
      usage = { currentUsage: current, limit };
      perEvent = true;
    }
  }

  const base = { resource, currentUsage: usage.currentUsage, limit: usage.limit, planName: entitlement.plan.name, event, canPurchase };
  if (!canPurchase) return { ...base, askNames: await buyerNames(organizerId), addOn: null, plan: null };

  const needed = Math.max(params.needed ?? 0, usage.currentUsage + 1);
  const [addOn, plan] = await Promise.all([
    usage.limit === null ? null : addOnOffer(organizerId, resource, needed - usage.limit, event?.id ?? null, now),
    planOffer(organizerId, resource, perEvent, needed, params.needsStalls === true, entitlement, now),
  ]);
  return { ...base, askNames: [], addOn, plan };
}

async function buyerNames(organizerId: string): Promise<string[]> {
  const members = await prisma.organizerMembership.findMany({
    where: { organizerId, status: "active", userId: { not: null } },
    select: { role: true, customPermissions: true, user: { select: { fullName: true } } },
  });
  return members.filter((m) => organizerCan(m, "plan:purchase")).map((m) => m.user?.fullName?.trim()).filter((name): name is string => Boolean(name)).slice(0, 3);
}

async function addOnOffer(organizerId: string, resource: LimitResource, missing: number, eventId: string | null, now: Date): Promise<LimitOffer["addOn"]> {
  const quote = await quoteAddOns(organizerId, now);
  const kind = ADD_ON_FOR[resource];
  const offer = quote.offers.find((o) => o.kind === kind);
  if (!offer) return null;
  const left = kind === "ATTENDEES" ? (eventId ? quote.events.find((e) => e.id === eventId)?.packsLeft : 0) : offer.packsLeft;
  // Not an event that can still have attendees added.
  if (left === undefined) return null;
  const packs = Math.max(1, Math.ceil(missing / offer.packSize));
  if (packs > MAX_PACKS_PER_PURCHASE || (left !== null && packs > left)) return null;
  return { kind, packs, quantity: packs * offer.packSize, amount: packs * offer.unitPrice, validUntil: kind === "ATTENDEES" ? null : quote.validUntil };
}

async function planOffer(
  organizerId: string, resource: LimitResource, perEvent: boolean, needed: number, needsStalls: boolean,
  entitlement: Awaited<ReturnType<typeof getOrganizerEntitlement>>, now: Date,
): Promise<LimitOffer["plan"]> {
  const [{ quotes }, exhibitions] = await Promise.all([
    quotePlans(organizerId, now),
    prisma.exhibition.count({ where: { organizerId, status: { notIn: ["completed", "cancelled"] } } }),
  ]);
  const plans = await prisma.plan.findMany({ where: { id: { in: quotes.map((q) => q.planId) } } });
  const used = (r: EntitlementUsage["resource"]) => entitlement.usage.find((u) => u.resource === r)?.currentUsage ?? 0;
  const fits = (limit: number | null, count: number) => limit === null || limit >= count;
  const need = (r: LimitResource) => (r === resource && !(r === "visitor" && perEvent) ? needed : used(r));
  const suitable = quotes
    .filter((q) => q.purchasable)
    .map((quote) => ({ quote, plan: plans.find((p) => p.id === quote.planId)! }))
    .filter(({ plan }) =>
      // Everything they have now must still fit, not only the thing that is full.
      fits(plan.eventLimit, need("exhibition")) && fits(plan.stallLimit, need("stall")) && fits(plan.exhibitorLimit, need("exhibitor")) &&
      fits(plan.teamMemberLimit, need("team_member")) && fits(plan.visitorLimit, need("visitor")) &&
      (!perEvent || fits(plan.attendeePerEventLimit, needed)) &&
      ((!needsStalls && exhibitions === 0) || planAllowsExhibitions(plan)))
    // What they would pay today, so a plan a launch offer makes free is never passed over for one that costs money.
    .sort((a, b) => a.quote.amount - b.quote.amount || a.quote.listPrice - b.quote.listPrice);
  const best = suitable[0];
  if (!best) return null;
  const { quote, plan } = best;
  return {
    code: quote.code, name: quote.name, amount: quote.amount, listPrice: quote.listPrice, offerCode: quote.offerCode,
    eventLimit: plan.eventLimit, attendeePerEventLimit: plan.attendeePerEventLimit, visitorLimit: plan.visitorLimit,
    exhibitorLimit: plan.exhibitorLimit, stallLimit: plan.stallLimit, teamMemberLimit: plan.teamMemberLimit,
  };
}

export interface EventAttendeeUse { id: string; title: string; organizerId: string; attendees: number; exhibitionId: string | null }

/** Paid and free places taken at each event that is not over yet, most first. `atLeast` keeps the list short. */
export async function upcomingEventAttendees(now: Date, { organizerId, atLeast = 1 }: { organizerId?: string; atLeast?: number } = {}): Promise<EventAttendeeUse[]> {
  return prisma.$queryRaw<EventAttendeeUse[]>`
    SELECT e."id", e."title", e."organizerId", x."id" AS "exhibitionId",
           (r.quantity - COALESCE(b.quantity, 0))::int AS attendees
      FROM "events" e
      JOIN "organizers" o ON o."id" = e."organizerId" AND NOT o."suspended"
      LEFT JOIN "exhibitions" x ON x."eventId" = e."id"
      JOIN LATERAL (
        SELECT SUM(res."quantity") AS quantity FROM "event_ticket_reservations" res
          JOIN "event_ticket_orders" ord ON ord."id" = res."orderId" AND ord."status" = 'PAID'
         WHERE res."eventId" = e."id") r ON r.quantity IS NOT NULL
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS quantity FROM "event_tickets" t JOIN "event_ticket_orders" ord ON ord."id" = t."event_ticket_order_id" AND ord."status" = 'PAID'
         WHERE t."event_id" = e."id" AND t."status" IN ('REFUNDED', 'CANCELLED')) b ON true
     WHERE e."archivedAt" IS NULL AND e."status" NOT IN ('COMPLETED', 'CANCELLED') AND COALESCE(e."endDate", e."startDate") >= ${new Date(now.getTime() - 86_400_000)}
       AND (${organizerId ?? null}::text IS NULL OR e."organizerId" = ${organizerId ?? null})
       AND r.quantity - COALESCE(b.quantity, 0) >= ${atLeast}
     ORDER BY attendees DESC, e."startDate" ASC
     LIMIT 500`;
}

/** The organizer's upcoming event that is closest to its attendee limit, for the plan page. */
export async function fullestEvent(organizerId: string, now = new Date()): Promise<{ id: string; title: string; attendees: number; limit: number | null } | null> {
  const events = await Promise.all(
    (await upcomingEventAttendees(now, { organizerId })).slice(0, 20).map(async (event) => ({
      id: event.id, title: event.title, attendees: event.attendees, limit: (await eventAttendeeLimit(prisma, organizerId, event.id, now)).limit,
    })),
  );
  return events.sort((a, b) => b.attendees / (b.limit || Infinity) - a.attendees / (a.limit || Infinity))[0] ?? null;
}
