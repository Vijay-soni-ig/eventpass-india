import type { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { withLockedEventAccess } from "../lib/lockedEventAccess";
import { logAudit } from "../lib/audit";
import { eventTicketMutationRateLimit } from "../middleware/rateLimit";
import { escapeCsvCell, formatIstDateTime } from "../lib/csv";
import { MAX_CHECKOUT_QUESTIONS, cleanOptions, listCheckoutQuestions, questionFieldsSchema, toQuestionView } from "../lib/eventCheckoutQuestions";

/**
 * Organizer screen for the extra questions asked at checkout: add, edit, reorder,
 * remove, and download what buyers answered. Same access rule as ticket types.
 */
const router = Router();
router.use(requireAuth, requireOrganizerAccess);

const MODULE_DISABLED = "Ticketing module is not enabled for this event";
const ANSWER_EXPORT_LIMIT = 5000;

async function ticketingEnabled(tx: Prisma.TransactionClient, eventId: string): Promise<boolean> {
  const enablement = await tx.eventModuleEnablement.findFirst({ where: { eventId, moduleType: "TICKETING", enabled: true }, select: { id: true } });
  return enablement !== null;
}

const eventIdQuery = z.string().uuid();

const createSchema = questionFieldsSchema.extend({ eventId: z.string().uuid() });
/** The kind of question is fixed once created, so existing answers always fit it. */
const updateSchema = z.object({
  label: z.string().trim().min(1, "Write the question").max(200).optional(),
  helpText: z.string().trim().max(300).nullable().optional(),
  options: z.array(z.string().max(100)).max(20).optional(),
  required: z.boolean().optional(),
}).strict();
const orderSchema = z.object({ eventId: z.string().uuid(), questionIds: z.array(z.string().uuid()).min(1).max(MAX_CHECKOUT_QUESTIONS) });

router.get("/", async (req, res) => {
  const eventId = eventIdQuery.safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "eventId is required" });
  const access = await withLockedEventAccess(eventId.data, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    const [questions, answeredOrders] = await Promise.all([
      listCheckoutQuestions(tx, event.id),
      tx.eventCheckoutAnswer.findMany({ where: { order: { eventId: event.id, status: "PAID" } }, select: { orderId: true }, distinct: ["orderId"] }),
    ]);
    return { kind: "ok", questions, answeredOrders: answeredOrders.length, max: MAX_CHECKOUT_QUESTIONS } as const;
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  return res.json({ questions: access.questions, answeredOrders: access.answeredOrders, max: access.max });
});

router.post("/", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const body = parsed.data;
  const options = cleanOptions(body.type, body.options);
  if (options === "invalid") return res.status(400).json({ error: "A multiple-choice question needs at least two different answers" });

  const access = await withLockedEventAccess(body.eventId, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    const live = await tx.eventCheckoutQuestion.findMany({ where: { eventId: event.id, archivedAt: null }, select: { position: true } });
    if (live.length >= MAX_CHECKOUT_QUESTIONS) return { kind: "too_many" } as const;
    const question = await tx.eventCheckoutQuestion.create({
      data: {
        eventId: event.id,
        label: body.label,
        helpText: body.helpText || null,
        type: body.type,
        options: options ?? undefined,
        required: body.required,
        position: live.reduce((max, row) => Math.max(max, row.position), -1) + 1,
      },
    });
    return { kind: "created", question } as const;
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  if (access.kind === "too_many") return res.status(409).json({ error: `An event can have at most ${MAX_CHECKOUT_QUESTIONS} checkout questions` });
  await logAudit({ actorUserId: req.user!.id, action: "eventCheckoutQuestion.created", entityType: "EventCheckoutQuestion", entityId: access.question.id, metadata: { eventId: body.eventId, label: body.label, type: body.type, required: body.required } });
  return res.status(201).json({ question: toQuestionView(access.question) });
});

router.put("/order", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const access = await withLockedEventAccess(parsed.data.eventId, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    const live = await tx.eventCheckoutQuestion.findMany({ where: { eventId: event.id, archivedAt: null }, select: { id: true } });
    const ids = new Set(live.map((row) => row.id));
    if (ids.size !== parsed.data.questionIds.length || !parsed.data.questionIds.every((id) => ids.has(id))) return { kind: "mismatch" } as const;
    for (const [position, id] of parsed.data.questionIds.entries()) {
      await tx.eventCheckoutQuestion.update({ where: { id }, data: { position } });
    }
    return { kind: "ok", questions: await listCheckoutQuestions(tx, event.id) } as const;
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  if (access.kind === "mismatch") return res.status(409).json({ error: "The questions changed. Reload and try again." });
  return res.json({ questions: access.questions });
});

router.patch("/:id", eventTicketMutationRateLimit, async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
  const scope = await prisma.eventCheckoutQuestion.findUnique({ where: { id: req.params.id }, select: { eventId: true } });
  if (!scope) return res.status(404).json({ error: "Question not found" });
  const body = parsed.data;
  const access = await withLockedEventAccess(scope.eventId, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    const existing = await tx.eventCheckoutQuestion.findFirst({ where: { id: req.params.id, eventId: event.id, archivedAt: null } });
    if (!existing) return { kind: "not_found" } as const;
    let options: string[] | null | undefined;
    if (body.options !== undefined) {
      const cleaned = cleanOptions(existing.type, body.options);
      if (cleaned === "invalid") return { kind: "invalid", message: "A multiple-choice question needs at least two different answers" } as const;
      options = cleaned;
    }
    const question = await tx.eventCheckoutQuestion.update({
      where: { id: existing.id },
      data: {
        ...(body.label !== undefined ? { label: body.label } : {}),
        ...(body.helpText !== undefined ? { helpText: body.helpText || null } : {}),
        ...(body.required !== undefined ? { required: body.required } : {}),
        ...(options !== undefined && options !== null ? { options } : {}),
      },
    });
    return { kind: "updated", question } as const;
  });
  if (!access || access.kind === "not_found") return res.status(404).json({ error: "Question not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  if (access.kind === "invalid") return res.status(400).json({ error: access.message });
  await logAudit({ actorUserId: req.user!.id, action: "eventCheckoutQuestion.updated", entityType: "EventCheckoutQuestion", entityId: access.question.id, metadata: { eventId: scope.eventId, changes: Object.keys(body) } });
  return res.json({ question: toQuestionView(access.question) });
});

/** A question buyers already answered is archived (its answers stay readable); an unanswered one is deleted. */
router.delete("/:id", eventTicketMutationRateLimit, async (req, res) => {
  const scope = await prisma.eventCheckoutQuestion.findUnique({ where: { id: req.params.id }, select: { eventId: true } });
  if (!scope) return res.status(404).json({ error: "Question not found" });
  const access = await withLockedEventAccess(scope.eventId, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    const existing = await tx.eventCheckoutQuestion.findFirst({ where: { id: req.params.id, eventId: event.id, archivedAt: null }, select: { id: true } });
    if (!existing) return { kind: "not_found" } as const;
    const answered = await tx.eventCheckoutAnswer.count({ where: { questionId: existing.id } });
    if (answered > 0) {
      await tx.eventCheckoutQuestion.update({ where: { id: existing.id }, data: { archivedAt: new Date() } });
      return { kind: "archived" } as const;
    }
    await tx.eventCheckoutQuestion.delete({ where: { id: existing.id } });
    return { kind: "deleted" } as const;
  });
  if (!access || access.kind === "not_found") return res.status(404).json({ error: "Question not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });
  await logAudit({ actorUserId: req.user!.id, action: "eventCheckoutQuestion.removed", entityType: "EventCheckoutQuestion", entityId: req.params.id, metadata: { eventId: scope.eventId, result: access.kind } });
  return res.json({ result: access.kind });
});

/** Paid orders with their answers, as a CSV with one column per question (removed questions included). */
router.get("/answers.csv", async (req, res) => {
  const eventId = eventIdQuery.safeParse(req.query.eventId);
  if (!eventId.success) return res.status(400).json({ error: "eventId is required" });
  const access = await withLockedEventAccess(eventId.data, req.user!, "ticketType:manage", async (tx, event) => {
    if (!(await ticketingEnabled(tx, event.id))) return { kind: "module_disabled" } as const;
    const [questions, orders] = await Promise.all([
      tx.eventCheckoutQuestion.findMany({ where: { eventId: event.id }, orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { position: "asc" }, { createdAt: "asc" }], select: { id: true, label: true } }),
      tx.eventTicketOrder.findMany({
        where: { eventId: event.id, status: "PAID" },
        orderBy: { createdAt: "asc" },
        take: ANSWER_EXPORT_LIMIT,
        select: {
          id: true,
          quantity: true,
          createdAt: true,
          answers: { select: { questionId: true, answer: true } },
          reservations: { select: { attendeeName: true, attendeeEmail: true, attendeePhone: true }, take: 1 },
        },
      }),
    ]);
    return { kind: "ok", questions, orders } as const;
  });
  if (!access) return res.status(404).json({ error: "Event not found" });
  if (access.kind === "module_disabled") return res.status(409).json({ error: MODULE_DISABLED });

  const header = ["Order", "Name", "Email", "Phone", "Tickets", "Ordered on", ...access.questions.map((question) => question.label)];
  const lines = [header.map(escapeCsvCell).join(",")];
  for (const order of access.orders) {
    const buyer = order.reservations[0];
    const byQuestion = new Map(order.answers.map((answer) => [answer.questionId, answer.answer]));
    const row = [order.id, buyer?.attendeeName ?? "", buyer?.attendeeEmail ?? "", buyer?.attendeePhone ?? "", order.quantity, formatIstDateTime(order.createdAt).slice(0, 10), ...access.questions.map((question) => byQuestion.get(question.id) ?? "")];
    lines.push(row.map(escapeCsvCell).join(","));
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="checkout-answers.csv"');
  return res.send("\uFEFF" + lines.join("\r\n") + "\r\n");
});

export default router;
