import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { aiDraftRateLimit, askEventRateLimit } from "../middleware/rateLimit";
import { organizerIdsWithPermission } from "../lib/access";
import { logAudit } from "../lib/audit";
import { AiError, aiAvailable, type AiPicture } from "../lib/ai/gateway";
import { draftExpo, MAX_BROCHURE_CHARS } from "../lib/ai/expoDraft";
import { choiceSchema, MAX_ASK_CHARS, readAsk, runAsk } from "../lib/ai/askEvent";
import { isoDay, todayInIndia } from "../lib/expoCalendar";

/** AI help for organizers. Every form it helps with works without it, so an answer of "not available" is not an error. */
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const MAX_PICTURES = 6;
const MIN_CHARS = 40;

// Kept in memory only: the pictures are read once and never saved.
const pictures = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: MAX_PICTURES, fields: 1, fieldSize: 400 * 1024 },
});

function readPictures(req: Request, res: Response, next: NextFunction) {
  pictures.array("pictures", MAX_PICTURES)(req, res, (error: unknown) => {
    if (!error) return next();
    const code = error instanceof multer.MulterError ? error.code : null;
    const message =
      code === "LIMIT_FILE_SIZE" ? "One of the pictures is too large (max 3MB)." : code === "LIMIT_FILE_COUNT" || code === "LIMIT_UNEXPECTED_FILE" ? `Add at most ${MAX_PICTURES} pictures.` : "This file could not be read. Try another one, or paste the text.";
    return res.status(400).json({ error: message });
  });
}

/** The kind of picture by its first bytes, not by what the browser called it. */
function pictureType(data: Buffer): AiPicture["mediaType"] | null {
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.subarray(0, 4).toString("latin1") === "RIFF" && data.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

router.get("/", async (req, res) => {
  const [creates, views, available] = await Promise.all([
    organizerIdsWithPermission(req.user!, "exhibition:create"),
    organizerIdsWithPermission(req.user!, "event:view"),
    aiAvailable(),
  ]);
  res.json({ expoDraft: available && creates.length > 0, ask: available && views.length > 0 });
});

router.post(
  "/expo-draft",
  aiDraftRateLimit,
  async (req, res, next) => {
    const organizerIds = await organizerIdsWithPermission(req.user!, "exhibition:create");
    if (organizerIds.length === 0) return res.status(403).json({ error: "You do not have permission to create exhibitions" });
    if (!(await aiAvailable())) {
      return res.status(503).json({ error: "AI help is not available right now. You can fill in the form yourself.", code: "AI_OFF" });
    }
    res.locals.organizerId = organizerIds[0];
    return next();
  },
  readPictures,
  async (req, res) => {
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0 && text.length < MIN_CHARS) {
      return res.status(400).json({ error: "Paste more of your brochure, or add the file." });
    }
    if (text.length > MAX_BROCHURE_CHARS) {
      return res.status(400).json({ error: "This is too long to read at once. Keep only the pages about dates, venue, stalls and prices." });
    }
    const read: AiPicture[] = [];
    for (const file of files) {
      const mediaType = pictureType(file.buffer);
      if (!mediaType) return res.status(400).json({ error: "Use a PDF, JPG, PNG or WebP file." });
      read.push({ mediaType, data: file.buffer });
    }
    const categories = await prisma.eventCategory.findMany({ where: { active: true }, select: { name: true }, orderBy: { name: "asc" } });
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const organizerId: string = res.locals.organizerId;
    try {
      const draft = await draftExpo({ userId: req.user!.id, organizerId, text, pictures: read, categories: categories.map((c) => c.name), today });
      if (!draft) return res.status(422).json({ error: "This does not look like an exhibition brochure. Check the file, or fill in the form yourself." });
      await logAudit({
        actorUserId: req.user!.id,
        action: "ai.expo_draft_read",
        entityType: "Organizer",
        entityId: organizerId,
        metadata: { pictures: read.length, characters: text.length },
      });
      return res.json({ draft });
    } catch (error) {
      if (error instanceof AiError) return res.status(error.status).json({ error: error.message, code: error.code });
      throw error;
    }
  },
);

const askLine = z.string().trim().min(2, "Write your question").max(MAX_ASK_CHARS, `Keep the question under ${MAX_ASK_CHARS} letters`);
const askBody = z.object({ question: askLine, earlier: askLine.nullish() });
/** The person picked one of their events: what the AI already chose is used again, so it is not asked twice. */
const pickBody = z.object({ choice: choiceSchema, event: z.string().regex(/^(event|exhibition):[A-Za-z0-9_-]{1,64}$/, "Unknown event") });

/** Ask your event: the AI picks a report and dates, the numbers are read here with this person's own permissions. */
router.post("/ask", askEventRateLimit, async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "event:view");
  if (organizerIds.length === 0) return res.status(403).json({ error: "You do not have permission to view events" });
  const parsed = askBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const choice = await readAsk({ userId: req.user!.id, organizerId: organizerIds[0], question: parsed.data.question, earlier: parsed.data.earlier ?? null, today: isoDay(todayInIndia()) });
    return res.json(await runAsk(req.user!, choice, null));
  } catch (error) {
    if (error instanceof AiError) return res.status(error.status).json({ error: error.message, code: error.code });
    throw error;
  }
});

router.post("/ask/event", askEventRateLimit, async (req, res) => {
  const parsed = pickBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  return res.json(await runAsk(req.user!, parsed.data.choice, parsed.data.event));
});

export default router;
