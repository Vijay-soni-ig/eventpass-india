import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { calendarEntries, isoDay, publicListingWhere, todayInIndia } from "../lib/expoCalendar";
import { contactRequestRateLimit, publicReadRateLimit } from "../middleware/rateLimit";

/** The public expo calendar and its "this is my expo" form. */
const router = Router();

router.get("/expo-calendar", publicReadRateLimit, async (_req, res) => {
  const entries = await calendarEntries();
  res.set("Cache-Control", "public, max-age=300");
  return res.json({ entries });
});

router.get("/expo-calendar/:slug", publicReadRateLimit, async (req, res) => {
  const listing = await prisma.expoListing.findUnique({
    where: { slug: req.params.slug },
    include: { category: { select: { name: true, slug: true } }, event: { select: { id: true, status: true, visibility: true, archivedAt: true } } },
  });
  if (!listing || listing.status !== "PUBLISHED") return res.status(404).json({ error: "Expo not found" });
  // Run on ExhibitTix now: send people to the page where they can book.
  const live = listing.event && listing.event.status === "PUBLISHED" && listing.event.visibility === "public" && !listing.event.archivedAt;
  if (live) return res.json({ movedTo: `/event/${listing.event!.id}` });
  return res.json({
    listing: {
      slug: listing.slug, name: listing.name, startDate: isoDay(listing.startDate), endDate: isoDay(listing.endDate),
      venue: listing.venue, city: listing.city, state: listing.state, organizerName: listing.organizerName, summary: listing.summary,
      officialUrl: listing.officialUrl, sourceUrl: listing.sourceUrl, checkedAt: isoDay(listing.checkedAt), category: listing.category,
      ended: listing.endDate < todayInIndia(),
    },
  });
});

const claimSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(100),
  email: z.string().trim().email("Enter a valid email address").max(254),
  phone: z.string().trim().regex(/^[+()\d][\d\s\-()]{6,19}$/, "Enter a valid phone number"),
  role: z.string().trim().min(2, "Say what you do at the expo").max(100),
  message: z.string().trim().max(1000).optional(),
  // Honeypot: people never see or fill this field.
  website: z.string().max(500).optional(),
});

router.post("/expo-calendar/:slug/claim", contactRequestRateLimit, async (req, res) => {
  const parsed = claimSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { name, phone, role, message, website } = parsed.data;
  if (website?.trim()) return res.status(202).json({ received: true });
  const email = parsed.data.email.toLowerCase();
  const listing = await prisma.expoListing.findFirst({ where: { AND: [{ slug: req.params.slug }, publicListingWhere] }, select: { id: true, name: true, city: true, slug: true, startDate: true, officialUrl: true } });
  if (!listing) return res.status(404).json({ error: "Expo not found" });

  // One open claim per person and expo. The answer is the same, so it tells nobody who has already asked.
  const source = `expo-claim:${listing.id}`;
  const open = await prisma.supportTicket.findFirst({
    where: { kind: "expo_claim", source, requesterEmail: email, status: { in: ["open", "in_progress", "waiting_customer"] } },
    select: { id: true },
  });
  if (open) return res.status(202).json({ received: true });

  const ticket = await prisma.supportTicket.create({
    data: {
      kind: "expo_claim", subject: `Expo claim: ${listing.name}`.slice(0, 180), category: "exhibition", priority: "high",
      requesterName: name, requesterEmail: email, source,
      messages: {
        create: {
          body: [
            `Expo: ${listing.name}, ${listing.city}, from ${isoDay(listing.startDate)} (/expo-calendar/${listing.slug})`,
            `Official website: ${listing.officialUrl}`,
            `Role: ${role}`, `Phone: ${phone}`, message ? `\n${message}` : null,
          ].filter(Boolean).join("\n"),
        },
      },
    },
    select: { id: true },
  });
  await logAudit({ actorUserId: null, action: "expoListing.claimed", entityType: "ExpoListing", entityId: listing.id, metadata: { ticketId: ticket.id } });
  return res.status(202).json({ received: true });
});

export default router;
