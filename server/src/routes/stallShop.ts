import { Router, type Request } from "express";
import { StallOrderStatus } from "@prisma/client";
import { z } from "zod";
import { exhibitorBusinessIdsWithPermission } from "../lib/access";
import { logAudit } from "../lib/audit";
import { UPI_ID_PATTERN } from "../lib/directPayments";
import { prisma } from "../lib/prisma";
import { ensureShop, itemView, makeOrder, MAX_ITEMS, MAX_LINES, MAX_ORDER_TOTAL, MAX_QUANTITY, moveOrder, orderForVisitor, shopForVisitor, shopSign, stallPlaces, type OrderResult } from "../lib/stallShop";
import { optionalAuth, requireAuth, requireExhibitorBusinessAccess } from "../middleware/auth";
import { stallOrderRateLimit, stallShopViewRateLimit, stallShopWriteRateLimit } from "../middleware/rateLimit";

const firstProblem = (error: z.ZodError) => ({ error: error.issues[0]?.message ?? "Check what you typed" });

// ---------- Visitor: no account needed ----------
export const publicStallShopRouter = Router();
const NO_SHOP = { error: "This stall isn't taking orders here." };

publicStallShopRouter.get("/order/:orderId", stallShopViewRateLimit, async (req, res) => {
  const order = await orderForVisitor(req.params.orderId);
  res.setHeader("Cache-Control", "no-store");
  return order ? res.json(order) : res.status(404).json({ error: "We can't find this order." });
});

/** The visitor's own word that they paid. It only moves the order up in the stall's list. */
publicStallShopRouter.post("/order/:orderId/said-paid", stallOrderRateLimit, async (req, res) => {
  await prisma.stallOrder.updateMany({ where: { id: req.params.orderId, status: "NEW", saidPaidAt: null }, data: { saidPaidAt: new Date() } });
  return res.json({ ok: true });
});

publicStallShopRouter.post("/order/:orderId/cancel", stallOrderRateLimit, async (req, res) => {
  const { count } = await prisma.stallOrder.updateMany({ where: { id: req.params.orderId, status: "NEW", saidPaidAt: null }, data: { status: "CANCELLED", cancelledAt: new Date() } });
  return count ? res.json({ ok: true }) : res.status(409).json({ error: "This order can't be cancelled here any more. Please ask at the stall." });
});

publicStallShopRouter.get("/:token", stallShopViewRateLimit, async (req, res) => {
  const found = await shopForVisitor(req.params.token);
  if (!found) return res.status(404).json(NO_SHOP);
  const { shop, place, selling } = found;
  res.setHeader("Cache-Control", "no-store");
  return res.json({
    companyName: place.companyName ?? "Stall", eventId: place.eventId, eventTitle: place.eventTitle, stallCodes: place.stallCodes, day: place.day, selling,
    items: selling ? shop.items.map(itemView) : [],
    limits: { quantity: MAX_QUANTITY, lines: MAX_LINES, total: MAX_ORDER_TOTAL },
  });
});

const orderInput = z.object({
  requestKey: z.string().uuid(),
  name: z.string().trim().min(1, "Type your name, so the stall can call you").max(40, "Keep the name under 40 letters"),
  lines: z.array(z.object({ itemId: z.string().uuid(), price: z.number().nonnegative(), quantity: z.number().int().min(1).max(MAX_QUANTITY) }).strict())
    .min(1, "Choose something first").max(MAX_LINES, `At most ${MAX_LINES} different things in one order`)
    .refine((lines) => new Set(lines.map((line) => line.itemId)).size === lines.length, "Choose each thing once"),
}).strict();

const REFUSED: Record<Exclude<OrderResult["kind"], "made">, { status: number; error: string }> = {
  gone: { status: 404, error: NO_SHOP.error },
  closed: { status: 409, error: "This stall has stopped taking orders. Please ask at the stall." },
  changed: { status: 409, error: "Something changed or sold out. Please check your order again." },
  too_much: { status: 409, error: "UPI allows up to ₹1,00,000 for one payment. Please make two orders." },
  busy: { status: 429, error: "This stall has too many open orders right now. Please order at the stall." },
};

publicStallShopRouter.post("/:token/orders", stallOrderRateLimit, optionalAuth, async (req, res) => {
  const parsed = orderInput.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(firstProblem(parsed.error));
  const result = await makeOrder(req.params.token, parsed.data, req.user?.id ?? null);
  if (result.kind !== "made") return res.status(REFUSED[result.kind].status).json({ error: REFUSED[result.kind].error, code: result.kind });
  return res.status(201).json({ orderId: result.orderId });
});

// ---------- Exhibitor ----------
export const exhibitorStallShopRouter = Router();
exhibitorStallShopRouter.use(requireAuth, requireExhibitorBusinessAccess);

const placeInput = z.object({ eventId: z.string().uuid(), exhibitorBusinessId: z.string().min(1).max(64) });
const NOT_HERE = { error: "Your company has no confirmed place at this event." };

/** The shop, when this person may act for the company and it has a confirmed place at the event. Orders stay readable after the event. */
async function shopScope(req: Request, permission: "lead:capture" | "exhibitorBusiness:manage", from: unknown) {
  const parsed = placeInput.safeParse(from);
  if (!parsed.success) return null;
  const { eventId, exhibitorBusinessId } = parsed.data;
  if (!(await exhibitorBusinessIdsWithPermission(req.user!, permission)).includes(exhibitorBusinessId)) return null;
  const [place] = await stallPlaces([exhibitorBusinessId], { eventId, over: true });
  return place ? { place, shop: await ensureShop(eventId, exhibitorBusinessId) } : null;
}
const placeOf = (req: Request) => ({ eventId: req.query.eventId, exhibitorBusinessId: req.query.exhibitorBusinessId });

exhibitorStallShopRouter.get("/", async (req, res) => {
  const [ids, managed] = await Promise.all([exhibitorBusinessIdsWithPermission(req.user!, "lead:capture"), exhibitorBusinessIdsWithPermission(req.user!, "exhibitorBusiness:manage")]);
  const places = await stallPlaces(ids, { over: true });
  // The one that is on now comes first, then what is coming; past events only while they hold orders.
  const used = new Set((await prisma.stallShop.findMany({ where: { exhibitorBusinessId: { in: ids }, orders: { some: {} } }, select: { eventId: true, exhibitorBusinessId: true } })).map((shop) => `${shop.eventId}:${shop.exhibitorBusinessId}`));
  const rank = { TODAY: 0, BEFORE: 1, OVER: 2 };
  return res.json({
    places: places.filter((place) => place.day !== "OVER" || used.has(`${place.eventId}:${place.exhibitorBusinessId}`))
      .sort((a, b) => rank[a.day] - rank[b.day])
      .map((place) => ({ ...place, canManage: managed.includes(place.exhibitorBusinessId) })),
  });
});

exhibitorStallShopRouter.get("/place", async (req, res) => {
  const scope = await shopScope(req, "lead:capture", placeOf(req));
  if (!scope) return res.status(404).json(NOT_HERE);
  const { shop } = scope;
  return res.json({ open: shop.open, upiId: shop.upiId, payeeName: shop.payeeName, items: shop.items.map(itemView), maxItems: MAX_ITEMS, sign: await shopSign(shop.eventId, shop.token) });
});

exhibitorStallShopRouter.put("/place", stallShopWriteRateLimit, async (req, res) => {
  const parsed = placeInput.extend({
    open: z.boolean(),
    upiId: z.string().trim().max(100).regex(UPI_ID_PATTERN, "Type a UPI ID like yourname@okhdfcbank"),
    payeeName: z.string().trim().min(2, "Type the name on your UPI account").max(100),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json(firstProblem(parsed.error));
  const { eventId, exhibitorBusinessId, ...settings } = parsed.data;
  const scope = await shopScope(req, "exhibitorBusiness:manage", { eventId, exhibitorBusinessId });
  if (!scope) return res.status(404).json(NOT_HERE);
  const { shop, place } = scope;
  if (settings.open && place.day === "OVER") return res.status(409).json({ error: "This event is over." });
  if (settings.open && !shop.open && shop.items.length === 0) return res.status(409).json({ error: "Add something to sell first." });
  await prisma.stallShop.update({ where: { id: shop.id }, data: settings });
  await logAudit({ actorUserId: req.user!.id, action: "stallShop.updated", entityType: "StallShop", entityId: shop.id, metadata: { ...settings, before: { open: shop.open, upiId: shop.upiId, payeeName: shop.payeeName } } });
  return res.json({ ok: true });
});

const itemInput = z.object({
  name: z.string().trim().min(1, "Type what you sell").max(80, "Keep the name under 80 letters"),
  price: z.number({ error: "Type the price" }).min(1, "The price is at least ₹1").max(MAX_ORDER_TOTAL, "The price is at most ₹1,00,000").refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, "Use at most two digits for paise"),
});

exhibitorStallShopRouter.post("/items", stallShopWriteRateLimit, async (req, res) => {
  const parsed = placeInput.extend(itemInput.shape).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json(firstProblem(parsed.error));
  const { eventId, exhibitorBusinessId, name, price } = parsed.data;
  const scope = await shopScope(req, "exhibitorBusiness:manage", { eventId, exhibitorBusinessId });
  if (!scope) return res.status(404).json(NOT_HERE);
  if (scope.shop.items.length >= MAX_ITEMS) return res.status(409).json({ error: `You can list ${MAX_ITEMS} things. Remove one first.` });
  const item = await prisma.stallShopItem.create({ data: { shopId: scope.shop.id, name, price } });
  return res.status(201).json(itemView(item));
});

/** An item this person may change: everyone at the stall may say "sold out", only managers change the rest. */
async function ownItem(req: Request, permission: "lead:capture" | "exhibitorBusiness:manage") {
  const ids = await exhibitorBusinessIdsWithPermission(req.user!, permission);
  return prisma.stallShopItem.findFirst({ where: { id: req.params.itemId, shop: { exhibitorBusinessId: { in: ids } } }, select: { id: true } });
}

exhibitorStallShopRouter.patch("/items/:itemId", stallShopWriteRateLimit, async (req, res) => {
  const parsed = z.union([z.object({ soldOut: z.boolean() }).strict(), itemInput.strict()]).safeParse(req.body);
  if (!parsed.success) {
    const problem = itemInput.strict().safeParse(req.body);
    return res.status(400).json(problem.error ? firstProblem(problem.error) : { error: "Check what you typed" });
  }
  const item = await ownItem(req, "soldOut" in parsed.data ? "lead:capture" : "exhibitorBusiness:manage");
  if (!item) return res.status(404).json({ error: "This is no longer on your list." });
  return res.json(itemView(await prisma.stallShopItem.update({ where: { id: item.id }, data: parsed.data })));
});

exhibitorStallShopRouter.delete("/items/:itemId", stallShopWriteRateLimit, async (req, res) => {
  const item = await ownItem(req, "exhibitorBusiness:manage");
  if (!item) return res.status(404).json({ error: "This is no longer on your list." });
  // Orders keep the name and price they were made with.
  await prisma.stallShopItem.delete({ where: { id: item.id } });
  return res.status(204).end();
});

exhibitorStallShopRouter.get("/orders", async (req, res) => {
  const scope = await shopScope(req, "lead:capture", placeOf(req));
  if (!scope) return res.status(404).json(NOT_HERE);
  const shopId = scope.shop.id;
  const select = { id: true, number: true, status: true, customerName: true, lines: true, total: true, saidPaidAt: true, createdAt: true } as const;
  const [waiting, paid, done, sold] = await Promise.all([
    // Someone who only looked and walked away leaves the list after two hours; "I have paid" always stays.
    prisma.stallOrder.findMany({ where: { shopId, status: "NEW", OR: [{ saidPaidAt: { not: null } }, { createdAt: { gte: new Date(Date.now() - 2 * 3_600_000) } }] }, orderBy: [{ saidPaidAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 200, select }),
    prisma.stallOrder.findMany({ where: { shopId, status: "PAID" }, orderBy: { paidAt: "asc" }, take: 200, select }),
    prisma.stallOrder.findMany({ where: { shopId, status: { in: ["HANDED_OVER", "CANCELLED"] } }, orderBy: { updatedAt: "desc" }, take: 50, select }),
    prisma.stallOrder.aggregate({ where: { shopId, status: { in: ["PAID", "HANDED_OVER"] } }, _sum: { total: true }, _count: true }),
  ]);
  const view = (rows: typeof waiting) => rows.map(({ saidPaidAt, total, ...order }) => ({ ...order, total: Number(total), saidPaid: saidPaidAt !== null }));
  return res.json({ waiting: view(waiting), paid: view(paid), done: view(done), sold: { orders: sold._count, total: Number(sold._sum.total ?? 0) } });
});

exhibitorStallShopRouter.post("/orders/:orderId", stallShopWriteRateLimit, async (req, res) => {
  const parsed = z.object({ from: z.nativeEnum(StallOrderStatus), to: z.nativeEnum(StallOrderStatus) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Check what you sent" });
  const ids = await exhibitorBusinessIdsWithPermission(req.user!, "lead:capture");
  const order = await prisma.stallOrder.findFirst({ where: { id: req.params.orderId, shop: { exhibitorBusinessId: { in: ids } } }, select: { id: true, shopId: true, number: true, total: true } });
  if (!order) return res.status(404).json({ error: "We can't find this order." });
  const { from, to } = parsed.data;
  if (!(await moveOrder(order.id, order.shopId, from, to, req.user!.id))) return res.status(409).json({ error: `Order ${order.number} was changed by someone else. The list is up to date now.` });
  await logAudit({ actorUserId: req.user!.id, action: "stallOrder.status_changed", entityType: "StallOrder", entityId: order.id, metadata: { from, to, total: Number(order.total) } });
  return res.json({ ok: true });
});
