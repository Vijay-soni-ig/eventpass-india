import { Router } from "express";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { publicSearchRateLimit } from "../middleware/rateLimit";

// The public exhibitor directory. A business appears only when its owner switched it on, its KYC is verified, it is not
// suspended and it has a name. Only brand fields are returned; tax, bank, address and owner details never leave here.
const router = Router();

const PUBLIC_SELECT = {
  id: true,
  companyName: true,
  logoUrl: true,
  website: true,
  businessType: true,
  directoryTagline: true,
  directoryCity: true,
} as const;

/** Prisma filter for businesses that may be shown. */
export const listedBusinessWhere: Prisma.ExhibitorBusinessWhereInput = {
  directoryListed: true,
  suspended: false,
  kycWorkflowStatus: "verified",
  companyName: { not: null },
};

const listQuery = z.object({
  q: z.string().trim().max(80).optional(),
  city: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(500).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

router.get("/exhibitor-directory", publicSearchRateLimit, async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { q, city, page, limit } = parsed.data;
  const where: Prisma.ExhibitorBusinessWhereInput = {
    ...listedBusinessWhere,
    ...(q ? { OR: [{ companyName: { contains: q, mode: "insensitive" } }, { businessType: { contains: q, mode: "insensitive" } }, { directoryTagline: { contains: q, mode: "insensitive" } }] } : {}),
    ...(city ? { directoryCity: { equals: city, mode: "insensitive" } } : {}),
  };
  const [total, businesses] = await Promise.all([
    prisma.exhibitorBusiness.count({ where }),
    prisma.exhibitorBusiness.findMany({ where, select: PUBLIC_SELECT, orderBy: [{ companyName: "asc" }, { id: "asc" }], skip: (page - 1) * limit, take: limit }),
  ]);
  return res.json({ businesses, total, page, pageSize: limit });
});

router.get("/exhibitor-directory/:id", publicSearchRateLimit, async (req, res) => {
  const now = new Date();
  const business = await prisma.exhibitorBusiness.findFirst({ where: { id: req.params.id, ...listedBusinessWhere }, select: PUBLIC_SELECT });
  if (!business) return res.status(404).json({ error: "Exhibitor not found" });
  // Upcoming public events they have been accepted into.
  const rows = await prisma.exhibitionExhibitor.findMany({
    where: {
      exhibitorBusinessId: business.id,
      status: { in: ["approved", "stall_pending", "stall_reserved", "payment_pending", "confirmed"] },
      exhibition: { event: { is: { status: "PUBLISHED", visibility: "public", archivedAt: null, OR: [{ endDate: null }, { endDate: { gte: now } }] } } },
    },
    select: { exhibition: { select: { event: { select: { id: true, title: true, startDate: true, endDate: true, city: true } } } } },
    take: 50,
  });
  const events = rows.map((r) => r.exhibition.event).filter((e): e is NonNullable<typeof e> => e !== null).sort((a, b) => (a.startDate?.getTime() ?? 0) - (b.startDate?.getTime() ?? 0));
  return res.json({ business, events });
});

export default router;
