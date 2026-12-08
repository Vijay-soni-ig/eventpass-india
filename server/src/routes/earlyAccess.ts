import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { earlyAccessRateLimit } from "../middleware/rateLimit";

// Pre-launch waitlist behind the public holding page. The public POST is anonymous,
// rate limited per IP, honeypot protected and always answers with the same shape so
// it cannot be used to discover which emails are already on the list.
export const earlyAccessPublicRouter = Router();
export const earlyAccessAdminRouter = Router();

const ROLES = ["organizer", "exhibitor", "visitor"] as const;

const signupSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().max(100).optional().or(z.literal("")),
  role: z.enum(ROLES),
  city: z.string().trim().max(80).optional().or(z.literal("")),
  organization: z.string().trim().max(150).optional().or(z.literal("")),
  consent: z.literal(true, { message: "Please agree to be contacted about ExhibitTix." }),
  // Honeypot: real people never fill this hidden field.
  website: z.string().max(200).optional(),
});

earlyAccessPublicRouter.post("/early-access", earlyAccessRateLimit, async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid request" });
  const d = parsed.data;
  if (d.website?.trim()) return res.status(202).json({ accepted: true });

  try {
    const row = await prisma.earlyAccessSignup.upsert({
      where: { email: d.email },
      create: { email: d.email, name: d.name || null, role: d.role, city: d.city || null, organization: d.organization || null, consent: true },
      update: { role: d.role, ...(d.name ? { name: d.name } : {}), ...(d.city ? { city: d.city } : {}), ...(d.organization ? { organization: d.organization } : {}) },
      select: { id: true },
    });
    await logAudit({ actorUserId: null, action: "marketing.early_access_signup", entityType: "EarlyAccessSignup", entityId: row.id, metadata: { role: d.role } });
    return res.status(202).json({ accepted: true });
  } catch (error) {
    console.error("Early access signup failed:", error);
    return res.status(500).json({ error: "Unable to save your details right now. Please try again." });
  }
});

const listQuery = z.object({
  role: z.enum(ROLES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

earlyAccessAdminRouter.use(requireAuth, requirePlatformAdmin);

earlyAccessAdminRouter.get("/", async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { role, page, limit } = parsed.data;
  const where = role ? { role } : {};
  const [total, items, byRole] = await Promise.all([
    prisma.earlyAccessSignup.count({ where }),
    prisma.earlyAccessSignup.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
    prisma.earlyAccessSignup.groupBy({ by: ["role"], _count: { _all: true } }),
  ]);
  res.json({ items, total, page, limit, countsByRole: Object.fromEntries(byRole.map((r) => [r.role, r._count._all])) });
});
