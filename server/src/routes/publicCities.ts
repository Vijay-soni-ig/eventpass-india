import { Router } from "express";
import { prisma } from "../lib/prisma";
import { publicReadRateLimit } from "../middleware/rateLimit";

// Public, read-only city catalogue for the homepage landmark tiles. Only active
// rows and only presentation fields are exposed.
const router = Router();

router.get("/cities", publicReadRateLimit, async (_req, res) => {
  const cities = await prisma.city.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, slug: true, state: true, aliases: true, imageUrl: true, imageSmallUrl: true, imageAlt: true, imageCredit: true, imageSourceUrl: true, featured: true },
  });
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json({ cities });
});

export default router;
