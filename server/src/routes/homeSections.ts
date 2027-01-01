import { Router } from "express";
import { publicReadRateLimit } from "../middleware/rateLimit";
import { normalizeCity } from "../lib/bannerSlots";
import { categoriesWithEvents, homeSections } from "../lib/homeSections";

const router = Router();

// Everything the home page shows below the banner that is counted across events: categories with something on, events per
// day, this week's Top 5, exhibitors to meet and visitors' reviews. Public data only, the same for the website and the apps.
router.get("/home/sections", publicReadRateLimit, async (req, res) => {
  const city = normalizeCity(typeof req.query.city === "string" ? req.query.city.slice(0, 120) : null);
  const sections = await homeSections(city);
  res.set("Cache-Control", "public, max-age=120");
  res.json(sections);
});

// The category tiles of the events list: every category with something coming up, in one city or everywhere.
router.get("/event-category-counts", publicReadRateLimit, async (req, res) => {
  const city = normalizeCity(typeof req.query.city === "string" ? req.query.city.slice(0, 120) : null);
  res.set("Cache-Control", "public, max-age=120");
  res.json({ categories: await categoriesWithEvents(city) });
});

export default router;
