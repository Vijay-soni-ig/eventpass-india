import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getActivePricingVersion } from "./pricingVersion";
import { getPaymentProvider } from "./payments";
import { createProviderOrderForPayment } from "./paymentService";
import { logAudit } from "./audit";
import { FREE_PLAN_ID, isPaidPeriodOver } from "./planPurchaseSettlement";
import { liveAddOnWhere } from "./addOnSettlement";

/**
 * Add-ons (pricing v2, approved 2026-12-13): an organizer buys a little more
 * of one limit instead of a bigger plan. Paid to ExhibitTix's own (platform)
 * gateway account like a plan purchase; the price, pack size and caps always
 * come from this file, never from the browser, and an add-on only counts
 * once its payment is verified (addOnSettlement.applyAddOnOutcome).
 *
 *   ATTENDEES    one event          STALLS / SEAT / ANNUAL_EVENT    while the plan period lasts
 */

export const ADD_ON_KINDS = ["ATTENDEES", "STALLS", "SEAT", "ANNUAL_EVENT"] as const;
export type AddOnKindCode = (typeof ADD_ON_KINDS)[number];

interface PackRule {
  /** What one pack adds. */
  size: number;
  price: number;
  /** Most the limit can reach with packs (plan limit + packs). Null: no cap. */
  maxTotal: number | null;
  /** Most packs of this kind (per event for attendees). Null: no cap. */
  maxPacks?: number | null;
}

type PlanRules = Partial<Record<AddOnKindCode, PackRule>>;

const SEAT: PackRule = { size: 1, price: 499, maxTotal: null };

/**
 * The defaults, from the approved price list. The live prices are the add_on_rates rows
 * (platform admins edit them); this list seeds that table and is used only when a plan has no rows.
 * Prices from the approved price list (/mnt/project-files/pricing/ExhibitTix-Plans-and-Add-ons-v2.md). */
export const ADD_ON_RULES: Record<string, PlanRules> = {
  free: { ATTENDEES: { size: 250, price: 1499, maxTotal: null, maxPacks: 1 }, STALLS: { size: 10, price: 1999, maxTotal: null, maxPacks: 1 }, SEAT },
  events_monthly: { ATTENDEES: { size: 500, price: 999, maxTotal: 2000 }, SEAT },
  events_yearly: { ATTENDEES: { size: 500, price: 999, maxTotal: 2000 }, SEAT },
  basic: { ATTENDEES: { size: 500, price: 2499, maxTotal: 2000 }, STALLS: { size: 25, price: 2999, maxTotal: 100 }, SEAT },
  starter: { ATTENDEES: { size: 500, price: 2499, maxTotal: 5000 }, STALLS: { size: 25, price: 3999, maxTotal: 250 }, SEAT },
  growth: { ATTENDEES: { size: 2500, price: 7499, maxTotal: null }, STALLS: { size: 50, price: 5999, maxTotal: null }, SEAT },
  growth_annual: { ATTENDEES: { size: 2500, price: 7499, maxTotal: null }, STALLS: { size: 50, price: 5999, maxTotal: null }, SEAT, ANNUAL_EVENT: { size: 1, price: 9999, maxTotal: null } },
};

/** The pack rules for a plan: the admin-edited rows, or the defaults when the plan has none. */
async function rulesFor(client: Client, planCode: string): Promise<PlanRules> {
  const rows = await client.addOnRate.findMany({ where: { planCode } });
  if (rows.length === 0) return ADD_ON_RULES[planCode] ?? {};
  const rules: PlanRules = {};
  for (const row of rows) rules[row.kind] = { size: row.packSize, price: Number(row.price), maxTotal: row.maxTotal, maxPacks: row.maxPacks };
  return rules;
}

/** Most packs one purchase can buy. */
export const MAX_PACKS_PER_PURCHASE = 10;
/** A pending add-on with an open payment holds its place against a cap for this long. */
const PENDING_HOLD_MINUTES = 30;

export class AddOnError extends Error {
  constructor(
    public readonly code: "ADD_ON_NOT_AVAILABLE" | "ADD_ON_CAP_REACHED" | "EVENT_REQUIRED" | "EVENT_NOT_FOUND" | "PAYMENTS_UNAVAILABLE",
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

type Client = typeof prisma | Prisma.TransactionClient;

async function currentPlan(client: Client, organizerId: string, now: Date) {
  const subscription = await client.subscription.findFirst({ where: { organizerId }, include: { plan: true }, orderBy: { createdAt: "desc" } });
  if (!subscription) return null;
  if (isPaidPeriodOver(subscription, now)) {
    const free = await client.plan.findUnique({ where: { id: FREE_PLAN_ID } });
    return free ? { plan: free, validUntil: null as Date | null } : null;
  }
  const paidPeriod = subscription.status === "active" && subscription.plan.code !== "free" ? subscription.currentPeriodEnd : null;
  return { plan: subscription.plan, validUntil: paidPeriod };
}

/** The plan's own limit for a kind (before add-ons). Null: unlimited. */
function baseLimit(plan: { attendeePerEventLimit: number | null; stallLimit: number | null; teamMemberLimit: number | null; eventLimit: number | null }, kind: AddOnKindCode): number | null {
  if (kind === "ATTENDEES") return plan.attendeePerEventLimit;
  if (kind === "STALLS") return plan.stallLimit;
  if (kind === "SEAT") return plan.teamMemberLimit;
  return plan.eventLimit;
}

/** Packs already bought (paid and live, or pending with a recent open payment) that count against a cap. */
async function packsHeld(client: Client, organizerId: string, kind: AddOnKindCode, eventId: string | null, now: Date) {
  const recent = new Date(now.getTime() - PENDING_HOLD_MINUTES * 60_000);
  const row = await client.addOnPurchase.aggregate({
    where: {
      kind,
      ...(eventId ? { eventId } : {}),
      OR: [liveAddOnWhere(organizerId, now), { organizerId, status: "pending", createdAt: { gt: recent } }],
    },
    _sum: { packs: true, quantityAdded: true },
  });
  return { packs: row._sum.packs ?? 0, added: row._sum.quantityAdded ?? 0 };
}

export interface AddOnOffer {
  kind: AddOnKindCode;
  packSize: number;
  unitPrice: number;
  /** Packs that can still be bought (for attendees: per event, so given per event in `events`). Null: no cap. */
  packsLeft: number | null;
  baseLimit: number | null;
  maxTotal: number | null;
}

/** What the organizer's current plan lets it buy, with the room left under each cap. Read-only. */
export async function quoteAddOns(organizerId: string, now = new Date(), client: Client = prisma) {
  const current = await currentPlan(client, organizerId, now);
  const rules = current ? await rulesFor(client, current.plan.code) : {};
  const offers: AddOnOffer[] = [];
  for (const kind of ADD_ON_KINDS) {
    const rule = rules[kind];
    if (!rule || !current) continue;
    const base = baseLimit(current.plan, kind);
    // An unlimited limit needs no add-on.
    if (base === null) continue;
    const packsLeft = kind === "ATTENDEES" ? null : await packsRoom(client, organizerId, kind, null, rule, base, now);
    offers.push({ kind, packSize: rule.size, unitPrice: rule.price, packsLeft, baseLimit: base, maxTotal: rule.maxTotal });
  }
  // Events the attendee pack can be bought for: this organizer's events that have not ended.
  const events = rules.ATTENDEES && current && current.plan.attendeePerEventLimit !== null
    ? await client.event.findMany({
        where: { organizerId, archivedAt: null, status: { notIn: ["COMPLETED", "CANCELLED"] }, endDate: { gt: now } },
        select: { id: true, title: true, startDate: true },
        orderBy: { startDate: "asc" },
        take: 50,
      })
    : [];
  const eventRooms = await Promise.all(events.map(async (event) => ({
    id: event.id,
    title: event.title,
    startDate: event.startDate,
    packsLeft: await packsRoom(client, organizerId, "ATTENDEES", event.id, rules.ATTENDEES!, current!.plan.attendeePerEventLimit!, now),
  })));
  return { planCode: current?.plan.code ?? null, planName: current?.plan.name ?? null, validUntil: current?.validUntil ?? null, offers, events: eventRooms };
}

async function packsRoom(client: Client, organizerId: string, kind: AddOnKindCode, eventId: string | null, rule: PackRule, base: number, now: Date): Promise<number | null> {
  const held = await packsHeld(client, organizerId, kind, eventId, now);
  const byPacks = rule.maxPacks == null ? null : rule.maxPacks - held.packs;
  const byTotal = rule.maxTotal === null ? null : Math.floor((rule.maxTotal - base - held.added) / rule.size);
  const rooms = [byPacks, byTotal].filter((n): n is number => n !== null);
  return rooms.length === 0 ? null : Math.max(0, Math.min(...rooms));
}

export async function listAddOnPurchases(organizerId: string, now = new Date()) {
  // A checkout left open longer than the hold is abandoned: leave it out of the list.
  const recent = new Date(now.getTime() - PENDING_HOLD_MINUTES * 60_000);
  const rows = await prisma.addOnPurchase.findMany({
    where: { organizerId, OR: [{ status: { in: ["paid", "refunded"] } }, { status: "pending", createdAt: { gte: recent } }] },
    include: { event: { select: { id: true, title: true } } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  return rows.map((r) => ({
    id: r.id, kind: r.kind, packs: r.packs, quantityAdded: r.quantityAdded, amount: Number(r.amount), currency: r.currency,
    status: r.status, event: r.event, validUntil: r.validUntil, paidAt: r.paidAt, createdAt: r.createdAt,
  }));
}

/**
 * Starts buying an add-on. Under the organizer lock, re-reads the plan and
 * checks the cap (counting other recent open purchases), so two clicks can't
 * buy past it. Returns a gateway order to pay.
 */
export async function startAddOnPurchase(params: { organizerId: string; userId: string; kind: AddOnKindCode; packs: number; eventId?: string | null }) {
  const now = new Date();
  const pricingVersion = await getActivePricingVersion();
  const platformProvider = getPaymentProvider();

  const created = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "organizers" WHERE "id" = ${params.organizerId} FOR UPDATE`;
    const current = await currentPlan(tx, params.organizerId, now);
    const rule = current ? (await rulesFor(tx, current.plan.code))[params.kind] : undefined;
    const base = current ? baseLimit(current.plan, params.kind) : null;
    if (!current || !rule || base === null) throw new AddOnError("ADD_ON_NOT_AVAILABLE", "This add-on isn't available on your plan.", 409);

    let eventId: string | null = null;
    if (params.kind === "ATTENDEES") {
      if (!params.eventId) throw new AddOnError("EVENT_REQUIRED", "Choose the event the extra attendees are for.");
      const event = await tx.event.findFirst({ where: { id: params.eventId, organizerId: params.organizerId, archivedAt: null, status: { notIn: ["COMPLETED", "CANCELLED"] } }, select: { id: true } });
      if (!event) throw new AddOnError("EVENT_NOT_FOUND", "That event wasn't found among your upcoming events.", 404);
      eventId = event.id;
    }
    const room = await packsRoom(tx, params.organizerId, params.kind, eventId, rule, base, now);
    if (room !== null && params.packs > room) {
      throw new AddOnError("ADD_ON_CAP_REACHED", room === 0 ? "You've reached the most this plan can add. A bigger plan has more room." : `You can add ${room} more pack${room === 1 ? "" : "s"} on this plan.`, 409);
    }

    const amount = rule.price * params.packs;
    const payment = await tx.payment.create({
      data: {
        amount, baseAmount: amount, currency: "INR", provider: platformProvider.name, paymentAccountId: null, status: "created",
        platformFeeAmount: 0, gatewayFeeAmount: 0, taxAmount: 0, discountAmount: 0, organizerAmount: 0, platformRevenueAmount: amount,
        pricingVersionId: pricingVersion.id,
        metadata: { kind: "add_on_purchase", addOnKind: params.kind, planCode: current.plan.code } as Prisma.InputJsonValue,
      },
    });
    const addOn = await tx.addOnPurchase.create({
      data: {
        organizerId: params.organizerId, kind: params.kind, eventId, planCode: current.plan.code, packs: params.packs, quantityAdded: rule.size * params.packs,
        unitPrice: rule.price, amount, currency: "INR", purchasedByUserId: params.userId, paymentId: payment.id, status: "pending",
        // Organizer-wide add-ons end with the paid period they were bought in; an event's attendees last as long as the event.
        validUntil: params.kind === "ATTENDEES" ? null : current.validUntil,
      },
    });
    return { addOn, paymentId: payment.id };
  });

  await logAudit({
    actorUserId: params.userId,
    action: "subscription.add_on_purchase_started",
    entityType: "Organizer",
    entityId: params.organizerId,
    metadata: { addOnPurchaseId: created.addOn.id, paymentId: created.paymentId, kind: params.kind, packs: params.packs, eventId: created.addOn.eventId, amount: Number(created.addOn.amount) },
  });

  let opened;
  try {
    opened = await createProviderOrderForPayment({ paymentId: created.paymentId, notes: { kind: "add_on_purchase", addOnPurchaseId: created.addOn.id } });
  } catch {
    await prisma.addOnPurchase.updateMany({ where: { id: created.addOn.id, status: "pending" }, data: { status: "failed" } });
    throw new AddOnError("PAYMENTS_UNAVAILABLE", "We couldn't reach the payment gateway. Please try again in a minute.", 502);
  }
  const p = opened.payment;
  return {
    addOn: { id: created.addOn.id, kind: created.addOn.kind, packs: created.addOn.packs, quantityAdded: created.addOn.quantityAdded, amount: Number(created.addOn.amount) },
    payment: { id: p.id, amount: String(p.amount), currency: p.currency, status: p.status, provider: p.provider, providerOrderId: p.providerOrderId },
    order: opened.order,
  };
}
