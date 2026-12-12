import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess, requirePlatformAdmin } from "../middleware/auth";
import { eventMutationRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { slugifyCategoryName } from "../lib/eventMapping";

/**
 * Languages an event can be held in: a global list (no organizerId), so platform admins manage it,
 * the same way as event categories. Archive, never delete: events keep the languages they had.
 */
export const platformEventLanguagesRouter = Router();
platformEventLanguagesRouter.use(requireAuth, requirePlatformAdmin);

const listQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  active: z.enum(["true", "false", "all"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

platformEventLanguagesRouter.get("/", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, active, page, limit } = parsed.data;
  const where = {
    ...(active === "true" ? { active: true } : active === "false" ? { active: false } : {}),
    ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" as const } }, { slug: { contains: search, mode: "insensitive" as const } }] } : {}),
  };
  const [languages, total] = await Promise.all([
    prisma.eventLanguage.findMany({
      where,
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }, { id: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
      include: { _count: { select: { events: true } } },
    }),
    prisma.eventLanguage.count({ where }),
  ]);
  res.json({
    languages: languages.map(({ _count, ...language }) => ({ ...language, eventCount: _count.events })),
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
  return prisma.eventLanguage.findFirst({
    where: { name: { equals: name.trim(), mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
}

const isUniqueViolation = (err: unknown) => err instanceof Error && "code" in err && (err as { code?: string }).code === "P2002";

platformEventLanguagesRouter.post("/", eventMutationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { name, slug, active, sortOrder } = parsed.data;
  const resolvedSlug = slug || slugifyCategoryName(name);
  if (!resolvedSlug) return res.status(400).json({ error: "Could not derive a valid slug from name" });
  // Names are unique regardless of letter case, otherwise "Hindi" and "hindi" both show in pickers.
  if (await nameTaken(name)) return res.status(409).json({ error: `A language named "${name}" already exists` });

  let language;
  try {
    language = await prisma.eventLanguage.create({ data: { name, slug: resolvedSlug, active, sortOrder } });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: `A language with slug "${resolvedSlug}" already exists` });
    throw err;
  }
  await logAudit({ actorUserId: req.user!.id, action: "eventLanguage.created", entityType: "EventLanguage", entityId: language.id, metadata: { name: language.name, slug: language.slug } });
  res.status(201).json({ language });
});

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    slug: z.string().trim().min(1).max(80),
    active: z.boolean(),
    sortOrder: z.number().int(),
  })
  .partial();

platformEventLanguagesRouter.patch("/:id", eventMutationRateLimit, async (req, res) => {
  const existing = await prisma.eventLanguage.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Language not found" });
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const data = parsed.data;
  if (data.name !== undefined && (await nameTaken(data.name, existing.id))) {
    return res.status(409).json({ error: `A language named "${data.name}" already exists` });
  }

  let language;
  try {
    language = await prisma.eventLanguage.update({ where: { id: existing.id }, data });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: `A language with slug "${data.slug}" already exists` });
    throw err;
  }
  await logAudit({ actorUserId: req.user!.id, action: "eventLanguage.updated", entityType: "EventLanguage", entityId: language.id, metadata: { changedFields: Object.keys(data) } });
  res.json({ language });
});

platformEventLanguagesRouter.delete("/:id", eventMutationRateLimit, async (req, res) => {
  const existing = await prisma.eventLanguage.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "Language not found" });
  await prisma.eventLanguage.update({ where: { id: existing.id }, data: { active: false } });
  await logAudit({ actorUserId: req.user!.id, action: "eventLanguage.archived", entityType: "EventLanguage", entityId: existing.id, metadata: {} });
  res.status(204).send();
});

/** Read-only: the active languages organizers can mark an event with. */
export const eventLanguageReadRouter = Router();
eventLanguageReadRouter.use(requireAuth, requireOrganizerAccess);

eventLanguageReadRouter.get("/", async (_req, res) => {
  const languages = await prisma.eventLanguage.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, slug: true },
  });
  res.json({ languages });
});
