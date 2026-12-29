import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth } from "../middleware/auth";
import { followRateLimit } from "../middleware/rateLimit";
import { logAudit } from "../lib/audit";
import { listedBusinessWhere } from "./publicExhibitorDirectory";

/**
 * A person follows an exhibitor's public page and hears once when it gets a place at an expo. The actor is the
 * follower, so nothing here needs an exhibitor role. Exhibitors and visitors see only how many follow, never who.
 */
const router = Router();
router.use(requireAuth);

async function state(exhibitorBusinessId: string, userId: string) {
  const [followerCount, mine] = await Promise.all([
    prisma.exhibitorFollow.count({ where: { exhibitorBusinessId } }),
    prisma.exhibitorFollow.findUnique({ where: { exhibitorBusinessId_userId: { exhibitorBusinessId, userId } }, select: { id: true } }),
  ]);
  return { following: !!mine, followerCount };
}

const listed = (id: string) => prisma.exhibitorBusiness.findFirst({ where: { id, ...listedBusinessWhere }, select: { id: true } });

router.get("/mine", async (req, res) => {
  const rows = await prisma.exhibitorFollow.findMany({
    where: { userId: req.user!.id, business: listedBusinessWhere },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { business: { select: { id: true, companyName: true, logoUrl: true, directoryCity: true, businessType: true, _count: { select: { follows: true } } } } },
  });
  return res.json({ exhibitors: rows.map(({ business: { _count, ...business } }) => ({ ...business, followerCount: _count.follows })) });
});

router.get("/:id", async (req, res) => {
  if (!(await listed(req.params.id))) return res.status(404).json({ error: "Exhibitor not found" });
  return res.json(await state(req.params.id, req.user!.id));
});

router.post("/:id", followRateLimit, async (req, res) => {
  if (!(await listed(req.params.id))) return res.status(404).json({ error: "Exhibitor not found" });
  try {
    await prisma.exhibitorFollow.create({ data: { exhibitorBusinessId: req.params.id, userId: req.user!.id } });
    await logAudit({ actorUserId: req.user!.id, action: "exhibitor.followed", entityType: "ExhibitorBusiness", entityId: req.params.id, metadata: {} });
  } catch (err) {
    // Already following (a double tap) is not an error.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")) throw err;
  }
  return res.json(await state(req.params.id, req.user!.id));
});

/** Works for a business that is no longer listed too: stopping is always allowed. */
router.delete("/:id", followRateLimit, async (req, res) => {
  const { count } = await prisma.exhibitorFollow.deleteMany({ where: { exhibitorBusinessId: req.params.id, userId: req.user!.id } });
  if (count > 0) await logAudit({ actorUserId: req.user!.id, action: "exhibitor.unfollowed", entityType: "ExhibitorBusiness", entityId: req.params.id, metadata: {} });
  return res.json(await state(req.params.id, req.user!.id));
});

export default router;
