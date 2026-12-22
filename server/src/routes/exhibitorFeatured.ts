import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireExhibitorBusinessAccess } from "../middleware/auth";
import { eventMutationRateLimit, financialMutationRateLimit } from "../middleware/rateLimit";
import { exhibitorBusinessIdsWithPermission } from "../lib/access";
import { FEATURED_EXHIBITOR_PACKS } from "../lib/featuredPacks";
import { expireFeaturedListings } from "../lib/featuredSettlement";
import { FeaturedPurchaseError, startFeaturedExhibitorPurchase } from "../lib/featuredPurchase";

// Exhibitors pay to be featured in the public exhibitor directory: a Featured tag and first place for a set number of
// days. The price comes from the server's pack list. Only people who can manage the business can buy.
const router = Router();
router.use(requireAuth, requireExhibitorBusinessAccess);

router.get("/", async (req, res) => {
  const manageIds = await exhibitorBusinessIdsWithPermission(req.user!, "exhibitorBusiness:manage");
  if (manageIds.length === 0) return res.json({ packs: FEATURED_EXHIBITOR_PACKS, listings: [], canPay: false });
  await expireFeaturedListings();
  const listings = await prisma.featuredListing.findMany({
    where: { exhibitorBusinessId: { in: manageIds } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, exhibitorBusinessId: true, status: true, days: true, amount: true, currency: true, startsAt: true, endsAt: true, payBy: true, paidAt: true, createdAt: true },
  });
  return res.json({ packs: FEATURED_EXHIBITOR_PACKS, listings: listings.map((l) => ({ ...l, amount: Number(l.amount) })), canPay: true });
});

const buySchema = z.object({ businessId: z.string().trim().min(1).max(128).optional(), packId: z.string().trim().min(1).max(32) });

router.post("/", financialMutationRateLimit, async (req, res) => {
  const parsed = buySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const manageIds = await exhibitorBusinessIdsWithPermission(req.user!, "exhibitorBusiness:manage");
  if (manageIds.length === 0) return res.status(403).json({ error: "Only an owner or admin of the business can pay to feature it." });
  const headerId = req.get("X-Exhibitor-Business-Id")?.trim();
  const businessId = parsed.data.businessId ?? headerId ?? (manageIds.length === 1 ? manageIds[0] : undefined);
  if (!businessId) return res.status(400).json({ error: "Choose which business to feature." });
  try {
    const result = await startFeaturedExhibitorPurchase({ businessId, packId: parsed.data.packId, allowedBusinessIds: manageIds, userId: req.user!.id });
    return res.status(201).json(result);
  } catch (error) {
    if (error instanceof FeaturedPurchaseError) return res.status(error.status).json({ error: error.message, code: error.code });
    throw error;
  }
});

// Give up an unpaid attempt. A paid listing runs to its end, or a platform admin refunds it.
router.delete("/:id", eventMutationRateLimit, async (req, res) => {
  const ids = await exhibitorBusinessIdsWithPermission(req.user!, "exhibitorBusiness:manage");
  const listing = await prisma.featuredListing.findFirst({ where: { id: req.params.id, exhibitorBusinessId: { in: ids } }, select: { id: true, status: true } });
  if (!listing) return res.status(404).json({ error: "Listing not found" });
  if (listing.status !== "AWAITING_PAYMENT") return res.status(409).json({ error: "Only an unpaid listing can be cancelled." });
  // Only while still unpaid: a payment confirmed a moment ago must not be cancelled by a late tap.
  const cancelled = await prisma.featuredListing.updateMany({ where: { id: listing.id, status: "AWAITING_PAYMENT", paidAt: null }, data: { status: "EXPIRED", payBy: null } });
  if (cancelled.count === 0) return res.status(409).json({ error: "Only an unpaid listing can be cancelled." });
  return res.status(204).end();
});

export default router;
