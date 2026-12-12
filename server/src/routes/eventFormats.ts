import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess, requirePlatformAdmin } from "../middleware/auth";
import { eventMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { slugifyCategoryName } from "../lib/eventMapping";

/**
 * Session styles an event can have (Talk, Workshop, Screening...): a global list (no organizerId), so
 * platform admins manage it, the same way as event categories and languages. Archive, never delete:
 * events keep the format they had.
 */
export const platformEventFormatsRouter = Router();
platformEventFormatsRouter.use(requireAuth, requirePlatformAdmin);

const listQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  active: z.enum(["true", "false", "all"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

platformEventFormatsRouter.get("/", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, active, page, limit } = parsed.data;
  const where = {
    ...(active === "true" ? { active: true } : active === "false" ? { active: false } : {}),
    ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" as const } }, { slug: { contains: search, mode: "insensitive" as const } }] } : {}),
  };
  const [formats, total] = await Promise.all([
    prisma.eventFormat.findMany({
      where,
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
      include: { _count: { select: { events: true } } },
    }),
    prisma.eventFormat.count({ where }),
  ]);
  res.json({
    formats: formats.map(({ _count, ...format }) => ({ ...format, eventCount: _count.events })),
    total,
    page,
    pageSize: limit,
  });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
  slug: z.string().trim().max(80).optional(),
  active: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

async function nameTaken(name: string, exceptId?: string) {
  return prisma.eventFormat.findFirst({
    where: { name: { equals: name.trim(), mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
}

const isUniqueViolation = (err: unknown) => err instanceof Error && "code" in err && (err as { code?: string }).code === "P2002";

platformEventFormatsRouter.post("/", eventMutationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { name, slug, active, sortOrder } = parsed.data;
  const resolvedSlug = slug || slugifyCategoryName(name);
  if (!resolvedSlug) return res.status(400).json({ error: "Could not derive a valid slug from name" });
  // Names are unique regardless of letter case, otherwise "Hindi" and "hindi" both show in pickers.
  if (await nameTaken(name)) return res.status(409).json({ error: `A format named "${name}" already exists` });

  let format;
  try {
    format = await prisma.eventFormat.create({ data: { name, slug: resolvedSlug, active, sortOrder } });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: `A format with slug "${resolvedSlug}" already exists` });
    throw err;
  }
  await logAudit({ actorUserId: req.user!.id, action: "eventFormat.created", entityType: "EventFormat", entityId: format.id, metadata: { name: format.name, slug: format.slug } });
  res.status(201).json({ format });
});

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    slug: z.string().trim().min(1).max(80),
    active: z.boolean(),
    sortOrder: z.number().int(),
  })
  .partial();

platformEventFormatsRouter.patch("/:id", eventMutationRateLimit, async (req, res) => {
  const existing = await prisma.eventFormat.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Format not found" });
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const data = parsed.data;
  if (data.name !== undefined && (await nameTaken(data.name, existing.id))) {
    return res.status(409).json({ error: `A format named "${data.name}" already exists` });
  }

  let format;
  try {
    format = await prisma.eventFormat.update({ where: { id: existing.id }, data });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: `A format with slug "${data.slug}" already exists` });
    throw err;
  }
  await logAudit({ actorUserId: req.user!.id, action: "eventFormat.updated", entityType: "EventFormat", entityId: format.id, metadata: { changedFields: Object.keys(data) } });
  res.json({ format });
});

platformEventFormatsRouter.delete("/:id", eventMutationRateLimit, async (req, res) => {
  const existing = await prisma.eventFormat.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Format not found" });
  await prisma.eventFormat.update({ where: { id: existing.id }, data: { active: false } });
  await logAudit({ actorUserId: req.user!.id, action: "eventFormat.archived", entityType: "EventFormat", entityId: existing.id, metadata: {} });
  res.status(204).send();
});

/** Read-only: the active formats an organizer can give an event. */
export const eventFormatReadRouter = Router();
eventFormatReadRouter.use(requireAuth, requireOrganizerAccess);

eventFormatReadRouter.get("/", async (_req, res) => {
  const formats = await prisma.eventFormat.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, slug: true },
  });
  res.json({ formats });
});
