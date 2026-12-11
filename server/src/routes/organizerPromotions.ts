import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import type { User } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { uploadHomepageBanner, fileUrl, handleUpload } from "../middleware/upload";
import { eventMutationRateLimit, financialMutationRateLimit, uploadRateLimit } from "../middleware/rateLimit";
import { organizerIdsWithPermission } from "../lib/access";
import { deleteStoredFile, privateStoredFileReference } from "../lib/storage";
import { logAudit } from "../lib/audit";
import { MAX_OPEN_REQUESTS_PER_ORGANIZER, bannerWindow, dayBoundary, eventCanBePromoted, openRequestWhere } from "../lib/homepageBanners";
import {
  MIN_LEAD_DAYS,
  PAYMENT_WINDOW_HOURS,
  expireUnpaidBanners,
  findClash,
  heldBannersBetween,
  isValidSlot,
  leadTimeError,
  loadRates,
  normalizeCity,
  quoteBanner,
  slotAvailability,
} from "../lib/bannerSlots";
import { BannerPaymentError, startBannerPayment } from "../lib/bannerPurchase";
import { RefundError, requestRefund } from "../lib/refundService";

// Organizers buy a homepage slider position for one of their live events: they pick a position (1 to 5), all of India or
// one city, and the days; the price follows the platform's rate card. A platform admin reviews the picture
// (routes/platformBanners.ts); once approved the organizer pays, and only then does it show. It stops showing the
// moment the event is no longer public.
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const BANNER_SELECT = {
  id: true,
  organizerId: true,
  eventId: true,
  imageUrl: true,
  altText: true,
  status: true,
  startsAt: true,
  endsAt: true,
  requestNote: true,
  reviewNote: true,
  reviewedAt: true,
  createdAt: true,
  slot: true,
  targetCity: true,
  days: true,
  ratePerDay: true,
  amount: true,
  currency: true,
  complimentary: true,
  payBy: true,
  paidAt: true,
  refundedAt: true,
  clickCount: true,
  event: { select: { id: true, title: true } },
} as const;

type BannerRow = {
  amount: { toString(): string } | number;
  ratePerDay: { toString(): string } | number | null;
};

/** Money columns are Decimal; the browser gets plain numbers. */
function bannerView<T extends BannerRow>(row: T) {
  return { ...row, amount: Number(row.amount), ratePerDay: row.ratePerDay === null ? null : Number(row.ratePerDay) };
}

async function manageableOrganizerIds(user: User): Promise<string[]> {
  return organizerIdsWithPermission(user, "event:update");
}

async function requirePromoteBeforeUpload(req: Request, res: Response, next: NextFunction) {
  try {
    if ((await manageableOrganizerIds(req.user!)).length === 0) {
      return res.status(403).json({ error: "You do not have permission to promote this organizer's events" });
    }
    return next();
  } catch (error) {
    return next(error);
  }
}

router.get("/", async (req, res) => {
  const ids = await organizerIdsWithPermission(req.user!, "event:view");
  if (ids.length === 0) return res.json({ banners: [], canPay: false });
  await expireUnpaidBanners();
  const [rows, payIds] = await Promise.all([
    prisma.homepageBanner.findMany({ where: { organizerId: { in: ids } }, orderBy: { createdAt: "desc" }, select: BANNER_SELECT, take: 100 }),
    organizerIdsWithPermission(req.user!, "plan:purchase"),
  ]);
  const banners = rows.map((row) => ({ ...bannerView(row), canPay: payIds.includes(row.organizerId) }));
  return res.json({ banners, canPay: banners.some((b) => b.canPay) });
});

// The rate card and, when dates are given, what each position would cost for them and whether it is free.
router.get("/rates", async (req, res) => {
  if ((await manageableOrganizerIds(req.user!)).length === 0) {
    return res.status(403).json({ error: "You do not have permission to promote this organizer's events" });
  }
  await expireUnpaidBanners();
  const rates = await loadRates();
  const base = { rates, minLeadDays: MIN_LEAD_DAYS, paymentWindowHours: PAYMENT_WINDOW_HOURS };
  const startsOn = typeof req.query.startsOn === "string" ? req.query.startsOn : "";
  const endsOn = typeof req.query.endsOn === "string" ? req.query.endsOn : "";
  const startsAt = dayBoundary(startsOn, "start");
  const endsAt = dayBoundary(endsOn, "end");
  if (!startsAt || !endsAt || endsAt.getTime() < startsAt.getTime()) return res.json({ ...base, slots: null });
  const targetCity = normalizeCity(typeof req.query.city === "string" ? req.query.city : null);
  const held = await heldBannersBetween(prisma, startsAt, endsAt);
  return res.json({ ...base, slots: slotAvailability(rates, targetCity, startsAt, endsAt, held) });
});

// Events that can be promoted right now.
router.get("/eligible-events", async (req, res) => {
  const ids = await manageableOrganizerIds(req.user!);
  if (ids.length === 0) return res.json({ events: [] });
  const now = new Date();
  const events = await prisma.event.findMany({
    where: {
      organizerId: { in: ids },
      status: "PUBLISHED",
      visibility: "public",
      archivedAt: null,
      OR: [{ endDate: null }, { endDate: { gte: now } }],
    },
    orderBy: { startDate: "asc" },
    select: { id: true, title: true, startDate: true, endDate: true },
    take: 200,
  });
  return res.json({ events });
});

const createSchema = z.object({
  eventId: z.string().trim().min(1).max(128),
  startsOn: z.string().trim().min(1).max(10),
  endsOn: z.string().trim().min(1).max(10),
  slot: z.coerce.number().int().min(1).max(5),
  city: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
  altText: z.string().trim().max(200).optional(),
});

router.post("/", requirePromoteBeforeUpload, uploadRateLimit, handleUpload(uploadHomepageBanner, "image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Add a banner image." });

  // The image is already stored; every refusal below must remove it again.
  const imageUrl = fileUrl(req, "homepage-banners", req.file.filename);
  const stored = privateStoredFileReference("homepage-banners", req.file.filename);
  const discard = () => deleteStoredFile(stored);
  const refuse = async (status: number, error: string) => {
    await discard();
    return res.status(status).json({ error });
  };

  const parsed = createSchema.safeParse({
    eventId: req.body?.eventId,
    startsOn: req.body?.startsOn,
    endsOn: req.body?.endsOn,
    slot: req.body?.slot,
    city: req.body?.city || undefined,
    note: req.body?.note || undefined,
    altText: req.body?.altText || undefined,
  });
  if (!parsed.success) return refuse(400, parsed.error.issues[0].message);

  const organizerIds = await manageableOrganizerIds(req.user!);
  const event = await prisma.event.findFirst({
    where: { id: parsed.data.eventId, organizerId: { in: organizerIds } },
    select: { id: true, organizerId: true, title: true, status: true, visibility: true, archivedAt: true, endDate: true },
  });
  // Another organizer's event looks exactly like a missing one.
  if (!event) return refuse(404, "Event not found");
  if (!eventCanBePromoted(event)) return refuse(409, "Only a published, public event that hasn't finished can be promoted.");

  const window = bannerWindow({ startsOn: parsed.data.startsOn, endsOn: parsed.data.endsOn, eventEndsAt: event.endDate });
  if ("error" in window) return refuse(400, window.error);
  const tooSoon = leadTimeError(window.startsAt);
  if (tooSoon) return refuse(400, tooSoon);

  // The price is worked out here from the rate card; the browser only names the position and the audience.
  if (!isValidSlot(parsed.data.slot)) return refuse(400, "Choose a banner position from 1 to 5.");
  const targetCity = normalizeCity(parsed.data.city);
  await expireUnpaidBanners();
  const rate = (await loadRates()).find((r) => r.slot === parsed.data.slot);
  if (!rate) return refuse(400, "That banner position is not for sale.");
  const quote = quoteBanner(rate, targetCity, window.startsAt, window.endsAt);
  const held = await heldBannersBetween(prisma, window.startsAt, window.endsAt);
  if (findClash({ slot: quote.slot, targetCity, startsAt: window.startsAt, endsAt: window.endsAt }, held)) {
    return refuse(409, "That position is already booked for some of those days. Pick another position or other dates.");
  }

  const open = await prisma.homepageBanner.count({ where: openRequestWhere(event.organizerId) });
  if (open >= MAX_OPEN_REQUESTS_PER_ORGANIZER) {
    return refuse(409, `You can have at most ${MAX_OPEN_REQUESTS_PER_ORGANIZER} banner requests open at a time. Withdraw one or wait for it to finish.`);
  }

  try {
    const banner = await prisma.homepageBanner.create({
      data: {
        organizerId: event.organizerId,
        eventId: event.id,
        imageUrl,
        altText: parsed.data.altText || event.title,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        slot: quote.slot,
        targetCity,
        days: quote.days,
        ratePerDay: quote.ratePerDay,
        amount: quote.amount,
        requestNote: parsed.data.note ?? null,
        requestedById: req.user!.id,
      },
      select: BANNER_SELECT,
    });
    await logAudit({
      actorUserId: req.user!.id,
      action: "homepage_banner.requested",
      entityType: "HomepageBanner",
      entityId: banner.id,
      metadata: { organizerId: event.organizerId, eventId: event.id, startsAt: window.startsAt.toISOString(), endsAt: window.endsAt.toISOString(), slot: quote.slot, targetCity, amount: quote.amount },
    });
    return res.status(201).json({ banner: bannerView(banner) });
  } catch (error) {
    await discard();
    throw error;
  }
});

// Pay for an approved banner. Only the organizer's owner (the plan:purchase permission) can spend money. The amount is the
// one fixed at request time; the body is empty. The banner goes live once the payment is verified.
router.post("/:id/pay", financialMutationRateLimit, async (req, res) => {
  const payIds = await organizerIdsWithPermission(req.user!, "plan:purchase");
  if (payIds.length === 0) return res.status(403).json({ error: "Only the organizer's owner can pay for a banner." });
  try {
    const result = await startBannerPayment({ bannerId: req.params.id, allowedOrganizerIds: payIds, userId: req.user!.id });
    return res.status(201).json(result);
  } catch (error) {
    if (error instanceof BannerPaymentError) return res.status(error.status).json({ error: error.message, code: error.code });
    throw error;
  }
});

// Withdraw a request (or stop a banner). Before a paid banner has started, the money goes back in full; once it has
// started, it simply stops and nothing is returned. The row and its image are kept for the record.
router.delete("/:id", eventMutationRateLimit, async (req, res) => {
  const ids = await manageableOrganizerIds(req.user!);
  const banner = await prisma.homepageBanner.findFirst({
    where: { id: req.params.id, organizerId: { in: ids } },
    select: { id: true, organizerId: true, status: true, startsAt: true, paymentId: true, paidAt: true, amount: true },
  });
  if (!banner) return res.status(404).json({ error: "Banner not found" });
  if (banner.status === "WITHDRAWN" || banner.status === "REFUNDED") return res.status(204).end();

  const paid = banner.paidAt !== null && Number(banner.amount) > 0 && banner.paymentId !== null;
  const refundable = paid && banner.startsAt.getTime() > Date.now();
  await prisma.homepageBanner.update({ where: { id: banner.id }, data: { status: "WITHDRAWN", payBy: null } });
  await logAudit({
    actorUserId: req.user!.id,
    action: "homepage_banner.withdrawn",
    entityType: "HomepageBanner",
    entityId: banner.id,
    metadata: { organizerId: banner.organizerId, previousStatus: banner.status, refundable },
  });

  if (!paid) return res.status(204).end();
  if (!refundable) {
    return res.status(200).json({ refund: "none", message: "The banner has started, so it stops showing but the fee is not returned." });
  }
  try {
    await requestRefund({
      paymentId: banner.paymentId!,
      reason: "CUSTOMER_REQUEST",
      reasonNote: "Banner withdrawn before it started",
      idempotencyKey: `banner-withdraw:${banner.id}`,
      requestedByUserId: req.user!.id,
    });
    return res.status(200).json({ refund: "requested", message: "The banner is withdrawn and your payment is being refunded in full." });
  } catch (error) {
    // The banner is already stopped; a refund that could not be started is left for a platform admin to finish.
    if (error instanceof RefundError) {
      await logAudit({
        actorUserId: req.user!.id,
        action: "homepage_banner.refund_needs_attention",
        entityType: "HomepageBanner",
        entityId: banner.id,
        metadata: { code: error.code, message: error.message },
      });
      return res.status(200).json({ refund: "pending_review", message: "The banner is withdrawn. We could not start the refund automatically; our team will finish it." });
    }
    throw error;
  }
});

export default router;
