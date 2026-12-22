import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { eventMutationRateLimit, financialMutationRateLimit } from "../middleware/rateLimit";
import { organizerIdsWithPermission } from "../lib/access";
import { eventCanBePromoted } from "../lib/homepageBanners";
import { FEATURED_PACKS } from "../lib/featuredPacks";
import { expireFeaturedListings } from "../lib/featuredSettlement";
import { FeaturedPurchaseError, startFeaturedPurchase } from "../lib/featuredPurchase";

// Organizers pay to feature one of their live events: a Featured badge and first place in the public events list for a
// set number of days. The price comes from the server's pack list. Only the organizer's owner (plan:purchase) pays.
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

router.get("/", async (req, res) => {
  const viewIds = await organizerIdsWithPermission(req.user!, "event:view");
  if (viewIds.length === 0) return res.json({ packs: FEATURED_PACKS, events: [], listings: [], canPay: false });
  await expireFeaturedListings();
  const now = new Date();
  const [events, listings, payIds] = await Promise.all([
    prisma.event.findMany({
      where: { organizerId: { in: viewIds }, status: "PUBLISHED", visibility: "public", archivedAt: null, OR: [{ endDate: null }, { endDate: { gte: now } }] },
      orderBy: { startDate: "asc" },
      select: { id: true, title: true, startDate: true, endDate: true, status: true, visibility: true, archivedAt: true },
      take: 200,
    }),
    prisma.featuredListing.findMany({
      where: { organizerId: { in: viewIds }, eventId: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, eventId: true, status: true, days: true, amount: true, currency: true, startsAt: true, endsAt: true, payBy: true, paidAt: true, createdAt: true, organizerId: true, event: { select: { title: true } } },
    }),
    organizerIdsWithPermission(req.user!, "plan:purchase"),
  ]);
  return res.json({
    packs: FEATURED_PACKS,
    events: events.filter((e) => eventCanBePromoted(e, now)).map((e) => ({ id: e.id, title: e.title, startDate: e.startDate, endDate: e.endDate })),
    listings: listings.map(({ event, amount, organizerId, ...l }) => ({ ...l, amount: Number(amount), eventTitle: event?.title ?? "", canPay: organizerId !== null && payIds.includes(organizerId) })),
    canPay: payIds.length > 0,
  });
});

const buySchema = z.object({ eventId: z.string().trim().min(1).max(128), packId: z.string().trim().min(1).max(32) });

router.post("/", financialMutationRateLimit, async (req, res) => {
  const parsed = buySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const payIds = await organizerIdsWithPermission(req.user!, "plan:purchase");
  if (payIds.length === 0) return res.status(403).json({ error: "Only the organizer's owner can pay to feature an event." });
  try {
    const result = await startFeaturedPurchase({ eventId: parsed.data.eventId, packId: parsed.data.packId, allowedOrganizerIds: payIds, userId: req.user!.id });
    return res.status(201).json(result);
  } catch (error) {
    if (error instanceof FeaturedPurchaseError) return res.status(error.status).json({ error: error.message, code: error.code });
    throw error;
  }
});

// Give up an unpaid attempt. A paid listing is not withdrawn here: it runs to its end, or a platform admin refunds it.
router.delete("/:id", eventMutationRateLimit, async (req, res) => {
  const ids = await organizerIdsWithPermission(req.user!, "plan:purchase");
  const listing = await prisma.featuredListing.findFirst({ where: { id: req.params.id, organizerId: { in: ids } }, select: { id: true, status: true } });
  if (!listing) return res.status(404).json({ error: "Listing not found" });
  if (listing.status !== "AWAITING_PAYMENT") return res.status(409).json({ error: "Only an unpaid listing can be cancelled." });
  // Only while still unpaid: a payment confirmed a moment ago must not be cancelled by a late tap.
  const cancelled = await prisma.featuredListing.updateMany({ where: { id: listing.id, status: "AWAITING_PAYMENT", paidAt: null }, data: { status: "EXPIRED", payBy: null } });
  if (cancelled.count === 0) return res.status(409).json({ error: "Only an unpaid listing can be cancelled." });
  return res.status(204).end();
});

export default router;
