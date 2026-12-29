import { Prisma, type StallOrderStatus } from "@prisma/client";
import QRCode from "qrcode";
import { upiPaymentUri } from "./directPayments";
import { isAfterLastDay, localDay } from "./eventDays";
import { newToken } from "./expoPass";
import { prisma } from "./prisma";
import { publicEventUrl } from "../routes/sitemap";

/**
 * Stall orders: an exhibitor sells at its stall, visitors order from the QR sign and pay the stall's own UPI ID.
 * ExhibitTix never holds, sees or confirms the money: only stall staff mark an order as paid, after looking in their
 * own UPI app. "I have paid" from the visitor is a message to the stall, nothing more.
 */
export const MAX_ITEMS = 60;
export const MAX_LINES = 20;
export const MAX_QUANTITY = 20;
/** UPI's own limit for one payment to a shop. */
export const MAX_ORDER_TOTAL = 100_000;
/** Unpaid orders of the last half hour; more than this is not a busy stall but somebody playing. */
const MAX_WAITING = 200;
const WAITING_MS = 30 * 60_000;

const liveEvent = { status: { in: ["PUBLISHED", "PAUSED", "COMPLETED"] }, archivedAt: null, moderationHeldAt: null, organizer: { suspended: false } } satisfies Prisma.EventWhereInput;
const eventSelect = { id: true, title: true, startDate: true, endDate: true, timezone: true } satisfies Prisma.EventSelect;
type EventDays = { startDate: Date | null; endDate: Date | null; timezone: string };

export type SaleDay = "BEFORE" | "TODAY" | "OVER";
export function saleDay(event: EventDays, now = new Date()): SaleDay {
  if (!event.startDate || localDay(now, event.timezone) < event.startDate.toISOString().slice(0, 10)) return "BEFORE";
  return isAfterLastDay(event.endDate ?? event.startDate, now, event.timezone) ? "OVER" : "TODAY";
}

export type StallPlace = { eventId: string; eventTitle: string; startDate: Date | null; endDate: Date | null; day: SaleDay; exhibitorBusinessId: string; companyName: string | null; stallCodes: string[] };

/** Where these companies have a confirmed place, for events that are on now or still to come (or over, when asked). */
export async function stallPlaces(businessIds: string[], { eventId, over = false }: { eventId?: string; over?: boolean } = {}): Promise<StallPlace[]> {
  const event = { ...liveEvent, ...(eventId ? { id: eventId } : {}) };
  const businesses = await prisma.exhibitorBusiness.findMany({
    where: { id: { in: businessIds }, suspended: false },
    select: {
      id: true, companyName: true,
      participations: { where: { status: "confirmed", exhibition: { event } }, select: { exhibition: { select: { event: { select: eventSelect } } }, stalls: { select: { code: true } } } },
      eventParticipations: { where: { status: "CONFIRMED", event }, select: { event: { select: eventSelect } } },
    },
  });
  const places = new Map<string, StallPlace>();
  for (const business of businesses) {
    const rows = [
      ...business.participations.map((row) => ({ event: row.exhibition.event, codes: row.stalls.flatMap((stall) => stall.code ?? []) })),
      ...business.eventParticipations.map((row) => ({ event: row.event, codes: [] as string[] })),
    ];
    for (const { event: at, codes } of rows) {
      if (!at || (!over && saleDay(at) === "OVER")) continue;
      const key = `${at.id}:${business.id}`;
      const known = places.get(key);
      if (known) known.stallCodes.push(...codes);
      else places.set(key, { eventId: at.id, eventTitle: at.title, startDate: at.startDate, endDate: at.endDate, day: saleDay(at), exhibitorBusinessId: business.id, companyName: business.companyName, stallCodes: codes });
    }
  }
  return [...places.values()].sort((a, b) => Number(a.startDate) - Number(b.startDate));
}

/** The shop of a place, made on first use: closed, without items. */
export async function ensureShop(eventId: string, exhibitorBusinessId: string) {
  await prisma.stallShop.createMany({ data: { eventId, exhibitorBusinessId, token: newToken() }, skipDuplicates: true });
  return prisma.stallShop.findUniqueOrThrow({ where: { eventId_exhibitorBusinessId: { eventId, exhibitorBusinessId } }, include: { items: { orderBy: { createdAt: "asc" } } } });
}

export async function shopSign(eventId: string, token: string) {
  const link = new URL(`/stall/${token}`, publicEventUrl(eventId)).toString();
  return { link, qrImage: await QRCode.toDataURL(link, { errorCorrectionLevel: "M", margin: 1, width: 640 }) };
}

/** What visitors see behind the QR sign, or null when the sign belongs to nothing that is live. */
export async function shopForVisitor(token: string) {
  const shop = await prisma.stallShop.findUnique({ where: { token }, include: { items: { orderBy: { createdAt: "asc" } } } });
  if (!shop) return null;
  const [place] = await stallPlaces([shop.exhibitorBusinessId], { eventId: shop.eventId, over: true });
  if (!place) return null;
  const selling = shop.open && place.day === "TODAY" && !!shop.upiId && !!shop.payeeName;
  return { shop, place, selling };
}

export const itemView = (item: { id: string; name: string; price: Prisma.Decimal; soldOut: boolean }) => ({ id: item.id, name: item.name, price: Number(item.price), soldOut: item.soldOut });

export type OrderLine = { name: string; price: number; quantity: number };
export type OrderInput = { requestKey: string; name: string; lines: Array<{ itemId: string; price: number; quantity: number }> };
export type OrderResult = { kind: "made"; orderId: string } | { kind: "closed" | "gone" | "changed" | "too_much" | "busy" };

export async function makeOrder(token: string, input: OrderInput, userId: string | null): Promise<OrderResult> {
  const found = await shopForVisitor(token);
  if (!found) return { kind: "gone" };
  const shopId = found.shop.id;
  return prisma.$transaction(async (tx) => {
    // The shop row is the queue: numbers follow each other and the same order sent twice stays one order.
    await tx.$queryRaw`SELECT "id" FROM "stall_shops" WHERE "id" = ${shopId} FOR UPDATE`;
    const same = await tx.stallOrder.findUnique({ where: { shopId_requestKey: { shopId, requestKey: input.requestKey } }, select: { id: true } });
    if (same) return { kind: "made", orderId: same.id };
    const shop = await tx.stallShop.findUniqueOrThrow({ where: { id: shopId }, include: { items: true } });
    if (!found.selling || !shop.open || !shop.upiId || !shop.payeeName) return { kind: "closed" };
    const items = new Map(shop.items.map((item) => [item.id, item]));
    const lines: OrderLine[] = [];
    let paise = 0;
    for (const line of input.lines) {
      const item = items.get(line.itemId);
      // The visitor pays the price they saw, or is asked to look again.
      if (!item || item.soldOut || Math.round(Number(item.price) * 100) !== Math.round(line.price * 100)) return { kind: "changed" };
      lines.push({ name: item.name, price: Number(item.price), quantity: line.quantity });
      paise += Math.round(Number(item.price) * 100) * line.quantity;
    }
    if (paise > MAX_ORDER_TOTAL * 100) return { kind: "too_much" };
    if ((await tx.stallOrder.count({ where: { shopId, status: "NEW", createdAt: { gte: new Date(Date.now() - WAITING_MS) } } })) >= MAX_WAITING) return { kind: "busy" };
    const { lastNumber } = await tx.stallShop.update({ where: { id: shopId }, data: { lastNumber: { increment: 1 } }, select: { lastNumber: true } });
    const order = await tx.stallOrder.create({
      data: { shopId, number: lastNumber, requestKey: input.requestKey, userId, customerName: input.name, lines, total: paise / 100, upiId: shop.upiId, payeeName: shop.payeeName },
      select: { id: true },
    });
    return { kind: "made", orderId: order.id };
  });
}

/** One order as the visitor sees it. The order's own long id is what opens it, like the link in an email. */
export async function orderForVisitor(id: string) {
  const order = await prisma.stallOrder.findUnique({ where: { id }, include: { shop: { select: { token: true, event: { select: { title: true } }, business: { select: { companyName: true } } } } } });
  if (!order) return null;
  const companyName = order.shop.business.companyName ?? "the stall";
  const total = Number(order.total);
  const upiUri = order.status === "NEW" ? upiPaymentUri(order, total, `Order ${order.number} ${companyName}`) : null;
  return {
    number: order.number, status: order.status, saidPaid: order.saidPaidAt !== null, customerName: order.customerName,
    lines: order.lines as OrderLine[], total, companyName, eventTitle: order.shop.event.title, shopToken: order.shop.token,
    pay: upiUri && { upiUri, qrImage: await QRCode.toDataURL(upiUri, { errorCorrectionLevel: "M", margin: 2, width: 480 }), upiId: order.upiId, payeeName: order.payeeName },
  };
}

/** From where an order may go on, for the stall. One step back is allowed: a wrong tap happens. */
const FROM: Record<StallOrderStatus, StallOrderStatus[]> = {
  NEW: ["PAID"],
  PAID: ["NEW", "HANDED_OVER"],
  HANDED_OVER: ["PAID"],
  CANCELLED: ["NEW", "PAID"],
};

/** Moves an order on, only from the state the staff member was looking at. Null when it moved in the meantime. */
export async function moveOrder(orderId: string, shopId: string, from: StallOrderStatus, to: StallOrderStatus, userId: string) {
  if (!FROM[to].includes(from)) return false;
  const now = new Date();
  const data: Prisma.StallOrderUncheckedUpdateManyInput = { status: to };
  if (to === "NEW") Object.assign(data, { paidAt: null, paidById: null });
  if (to === "PAID" && from === "NEW") Object.assign(data, { paidAt: now, paidById: userId });
  if (to === "PAID" && from === "HANDED_OVER") data.handedOverAt = null;
  if (to === "HANDED_OVER") data.handedOverAt = now;
  if (to === "CANCELLED") data.cancelledAt = now;
  const { count } = await prisma.stallOrder.updateMany({ where: { id: orderId, shopId, status: from }, data });
  return count === 1;
}
