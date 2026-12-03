import { Router } from "express";
import { z } from "zod";
import { httpUrl, httpUrlOrEmpty } from "../lib/httpUrl";
import { prisma } from "../lib/prisma";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { eventMutationRateLimit, uploadRateLimit } from "../middleware/rateLimit";
import { uploadCityImage, fileUrl, handleUpload } from "../middleware/upload";
import { deleteStoredFile, privateStoredFileReference } from "../lib/storage";
import { logAudit } from "../lib/audit";
import { slugifyCategoryName } from "../lib/eventMapping";

// City catalogue for the homepage landmark tiles. Global (no organizerId), so
// Super Admin only, same convention as Event Categories. Archive = active:false;
// rows are never hard-deleted.
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const listQuery = z.object({
  search: z.string().trim().max(200).optional(),
  active: z.enum(["true", "false", "all"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

router.get("/", async (req, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const { search, active, page, limit } = parsed.data;
  const where = {
    ...(active === "true" ? { active: true } : active === "false" ? { active: false } : {}),
    ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" as const } }, { slug: { contains: search, mode: "insensitive" as const } }, { state: { contains: search, mode: "insensitive" as const } }] } : {}),
  };
  const [cities, total] = await Promise.all([
    prisma.city.findMany({ where, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], skip: (page - 1) * limit, take: limit }),
    prisma.city.count({ where }),
  ]);
  res.json({ cities, total, page, pageSize: limit });
});

const aliasList = z.array(z.string().trim().min(1).max(80)).max(20).transform((a) => Array.from(new Set(a.map((x) => x.toLowerCase()))));
const text = (max: number) => z.string().trim().max(max).nullable();

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  slug: z.string().trim().max(80).optional(),
  state: text(80).optional(),
  aliases: aliasList.default([]),
  imageAlt: text(200).optional(),
  imageCredit: text(120).optional(),
  imageSourceUrl: httpUrl(300).nullable().optional(),
  imageLicence: text(120).optional(),
  active: z.boolean().default(true),
  featured: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(100000).default(0),
});

function isUniqueViolation(err: unknown) {
  return err instanceof Error && "code" in err && (err as { code?: string }).code === "P2002";
}

router.post("/", eventMutationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const data = parsed.data;
  const slug = data.slug?.trim() ? slugifyCategoryName(data.slug) : slugifyCategoryName(data.name);
  if (!slug) return res.status(400).json({ error: "Could not derive a valid slug from name" });
  try {
    const city = await prisma.city.create({ data: { ...data, slug } });
    await logAudit({ actorUserId: req.user!.id, action: "city.created", entityType: "City", entityId: city.id, metadata: { name: city.name, slug } });
    res.status(201).json({ city });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: `A city with slug "${slug}" already exists` });
    throw err;
  }
});

const updateSchema = createSchema.partial().extend({ slug: z.string().trim().min(1).max(80).optional() });

router.patch("/:id", eventMutationRateLimit, async (req, res) => {
  const existing = await prisma.city.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "City not found" });
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const data = { ...parsed.data, ...(parsed.data.slug ? { slug: slugifyCategoryName(parsed.data.slug) } : {}) };
  try {
    const city = await prisma.city.update({ where: { id: existing.id }, data });
    await logAudit({ actorUserId: req.user!.id, action: "city.updated", entityType: "City", entityId: city.id, metadata: { changedFields: Object.keys(data) } });
    res.json({ city });
  } catch (err) {
    if (isUniqueViolation(err)) return res.status(409).json({ error: `A city with slug "${data.slug}" already exists` });
    throw err;
  }
});

router.delete("/:id", eventMutationRateLimit, async (req, res) => {
  const existing = await prisma.city.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ error: "City not found" });
  await prisma.city.update({ where: { id: existing.id }, data: { active: false } });
  await logAudit({ actorUserId: req.user!.id, action: "city.archived", entityType: "City", entityId: existing.id, metadata: {} });
  res.status(204).send();
});

// Replace the landmark photo. Alt text is required so a tile never ships without it.
router.post("/:id/image", uploadRateLimit, handleUpload(uploadCityImage, "image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });
  const cleanup = () => deleteStoredFile(privateStoredFileReference("city-images", req.file!.filename));
  const meta = z.object({
    imageAlt: z.string().trim().min(3, "Describe the photo for screen readers").max(200),
    imageCredit: z.string().trim().max(120).optional(),
    imageSourceUrl: httpUrlOrEmpty(300).optional(),
    imageLicence: z.string().trim().max(120).optional(),
  }).safeParse(req.body ?? {});
  if (!meta.success) { await cleanup(); return res.status(400).json({ error: meta.error.issues[0].message }); }
  const existing = await prisma.city.findUnique({ where: { id: req.params.id } });
  if (!existing) { await cleanup(); return res.status(404).json({ error: "City not found" }); }

  const url = fileUrl(req, "city-images", req.file.filename);
  const city = await prisma.city.update({
    where: { id: existing.id },
    data: {
      imageUrl: url,
      imageSmallUrl: url,
      imageAlt: meta.data.imageAlt,
      imageCredit: meta.data.imageCredit || null,
      imageSourceUrl: meta.data.imageSourceUrl || null,
      imageLicence: meta.data.imageLicence || null,
    },
  });
  await logAudit({ actorUserId: req.user!.id, action: "city.imageReplaced", entityType: "City", entityId: city.id, metadata: {} });
  res.json({ city });
});

export default router;
