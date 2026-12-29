import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { assistantRateLimit, publicReadRateLimit } from "../middleware/rateLimit";
import { isoDay, todayInIndia } from "../lib/expoCalendar";
import { AiError, aiAvailable } from "../lib/ai/gateway";
import { ASSISTANT_SHARE, MAX_EARLIER, MAX_QUESTION_CHARS, readQuestion, runSearch } from "../lib/ai/expoAssistant";

/** The expo assistant: a question in English, Hindi or Gujarati, answered with real expos, stalls and exhibitors. */
const router = Router();

// Asked by every events page, so nothing about the limit or the spending is said, only yes or no.
router.get("/", publicReadRateLimit, async (_req, res) => {
  res.json({ available: await aiAvailable(ASSISTANT_SHARE) });
});

const line = z.string().trim().min(2, "Write your question").max(MAX_QUESTION_CHARS, `Keep the question under ${MAX_QUESTION_CHARS} letters`);
const askSchema = z.object({ question: line, earlier: z.array(line).max(MAX_EARLIER).default([]) });

router.post("/", requireAuth, assistantRateLimit, async (req, res) => {
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  try {
    const search = await readQuestion({ userId: req.user!.id, ...parsed.data, today: isoDay(todayInIndia()) });
    return res.json(await runSearch(search));
  } catch (error) {
    if (error instanceof AiError) return res.status(error.status).json({ error: error.message, code: error.code });
    throw error;
  }
});

export default router;
