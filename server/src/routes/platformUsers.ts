import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { User } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { logAudit } from "../lib/audit";
import { revokeAllUserSessions } from "../lib/authSession";
import { PASSWORD_RESET_MIN_INTERVAL_MS, requestPasswordReset } from "../lib/passwordReset";
import { MAX_USER_EXPORT_ROWS, USER_STATUSES, USER_TYPES, findPerson, listUsers, userDetail, usersCsv } from "../lib/platformUsers";
import { requireAuth, requirePlatformAdmin } from "../middleware/auth";
import { platformAdminMutationRateLimit } from "../middleware/rateLimit";

/** Every account on the platform: find a person, see how they use it, and help or stop them. */
const router = Router();
router.use(requireAuth, requirePlatformAdmin);

const filterShape = {
  search: z.string().trim().max(120).optional().transform((value) => value || undefined),
  type: z.enum(USER_TYPES).optional(),
  status: z.enum(USER_STATUSES).optional(),
  joined: z.coerce.number().int().min(1).max(366).optional(),
  tickets: z.enum(["some", "none"]).optional(),
};
const filtersSchema = z.object(filterShape);
const listSchema = z.object({
  ...filterShape,
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

router.get("/", async (req, res) => {
  const parsed = listSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Invalid users filter" });
  const { page, pageSize, ...filters } = parsed.data;
  res.json(await listUsers(filters, page, pageSize));
});

// Everyone's contact details in one file: a full administrator only, and the audit log keeps who took it.
router.get("/export", platformAdminMutationRateLimit, async (req, res) => {
  if (req.user!.platformRole !== "super_admin") return res.status(403).json({ error: "Only a full administrator can export users." });
  const parsed = filtersSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: "Invalid users filter" });
  const result = await usersCsv(parsed.data);
  if (!result) return res.status(413).json({ error: `An export holds up to ${MAX_USER_EXPORT_ROWS.toLocaleString("en-IN")} people. Narrow the filters and try again.` });
  await logAudit({ actorUserId: req.user!.id, action: "platform.users_exported", entityType: "User", metadata: { count: result.count, filters: { ...parsed.data } } });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="users-${new Date().toISOString().slice(0, 10)}.csv"`);
  return res.send(result.csv);
});

router.get("/:id", async (req, res) => {
  const user = await userDetail(req.params.id);
  if (!user) return res.status(404).json({ error: "User not found" });
  res.json({ user });
});

/** The person to change, or null once the refusal is sent. Someone on the admin team is only ever changed by a full administrator. */
async function personToChange(req: Request, res: Response): Promise<User | null> {
  const user = await findPerson(req.params.id);
  if (!user) {
    res.status(404).json({ error: "User not found" });
    return null;
  }
  if (user.platformRole && req.user!.platformRole !== "super_admin") {
    res.status(403).json({ error: "Only a full administrator can change a team member's account." });
    return null;
  }
  return user;
}

const suspendSchema = z.discriminatedUnion("suspended", [
  z.object({ suspended: z.literal(true), reason: z.string().trim().min(3, "Say why, in a few words").max(500) }),
  z.object({ suspended: z.literal(false) }),
]);

router.patch("/:id/suspend", platformAdminMutationRateLimit, async (req, res) => {
  const parsed = suspendSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: req.body?.suspended === true ? "Say why, in a few words" : "Invalid request" });
  const user = await personToChange(req, res);
  if (!user) return;
  const { suspended } = parsed.data;
  const reason = parsed.data.suspended ? parsed.data.reason : null;
  // Otherwise the last administrator could lock everyone out.
  if (suspended && user.platformRole) return res.status(409).json({ error: "This person is on the admin team. Remove them under Administrators first." });

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { suspended, suspendedReason: reason, suspendedAt: suspended ? new Date() : null } });
    if (suspended) await revokeAllUserSessions(user.id, tx);
  });
  await logAudit({ actorUserId: req.user!.id, action: suspended ? "platform.user_suspended" : "platform.user_reactivated", entityType: "User", entityId: user.id, metadata: { reason } });
  res.json({ ok: true });
});

router.post("/:id/log-out", platformAdminMutationRateLimit, async (req, res) => {
  const user = await personToChange(req, res);
  if (!user) return;
  await revokeAllUserSessions(user.id);
  await logAudit({ actorUserId: req.user!.id, action: "platform.user_logged_out_everywhere", entityType: "User", entityId: user.id });
  res.json({ ok: true });
});

router.post("/:id/password-link", platformAdminMutationRateLimit, async (req, res) => {
  const user = await personToChange(req, res);
  if (!user) return;
  if (user.suspended) return res.status(409).json({ error: "Reactivate this account first." });
  const recent = await prisma.passwordResetToken.findFirst({ where: { userId: user.id, createdAt: { gt: new Date(Date.now() - PASSWORD_RESET_MIN_INTERVAL_MS) } }, select: { id: true } });
  if (recent) return res.status(409).json({ error: "A link was sent less than a minute ago. Wait a moment and try again." });
  const sent = await requestPasswordReset(user.email);
  await logAudit({ actorUserId: req.user!.id, action: "platform.user_password_link_sent", entityType: "User", entityId: user.id, metadata: { delivered: sent } });
  if (!sent) return res.status(502).json({ error: "The email could not be sent. Try again in a few minutes." });
  res.json({ ok: true });
});

export default router;
