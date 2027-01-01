import { Router } from "express";
import { z } from "zod";
import { publicSearchRateLimit } from "../middleware/rateLimit";
import { listLandingLinks, loadLandingPage } from "../lib/landingPages";
import { getPublicTicketSummaries } from "./public";

/** Data for the search landing pages (/events/in/:city, /events/category/:category). Public and read-only. */
const router = Router();

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100);
const query = z.object({ city: slug.optional(), category: slug.optional() });

router.get("/landing", publicSearchRateLimit, async (req, res) => {
  const parsed = query.safeParse(req.query);
  if (!parsed.success || (!parsed.data.city && !parsed.data.category)) return res.status(400).json({ error: "Give a city and/or a category" });
  const page = await loadLandingPage(parsed.data.city ?? null, parsed.data.category ?? null);
  if (!page) return res.status(404).json({ error: "No upcoming events here" });
  // The same price line the events list shows on each card.
  const summaries = await getPublicTicketSummaries(page.topEvents.filter((event) => event.ticketing).map((event) => ({ id: event.id, exhibitionId: event.exhibitionId })));
  const topEvents = page.topEvents.map(({ exhibitionId, ticketing: _ticketing, ...event }) => ({ ...event, exhibition: exhibitionId ? { id: exhibitionId } : null, ticketSummary: summaries.get(event.id) ?? null }));
  res.set("Cache-Control", "public, max-age=120");
  return res.json({ page: { ...page, topEvents } });
});

router.get("/landing-links", publicSearchRateLimit, async (_req, res) => {
  res.set("Cache-Control", "public, max-age=300");
  return res.json(await listLandingLinks());
});

export default router;
