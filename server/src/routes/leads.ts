import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";
import { requireAuth, requireExhibitorBusinessAccess } from "../middleware/auth";
import { exhibitorBusinessIdsWithPermission, isPlatformAdmin } from "../lib/access";
import { logAudit } from "../lib/audit";
import { getExhibitorAnalytics } from "../lib/analyticsService";
import { Prisma, type User } from "@prisma/client";
import { dateString } from "../lib/validation";
import { leadMutationRateLimit } from "../middleware/rateLimit";
import { resolveActiveBusinessSelection } from "../lib/exhibitorBusinessSelection";
import { escapeCsvCell } from "../lib/csv";
import { can, exhibitorRoleToRole } from "../lib/permissions";

const router = Router();

router.use(requireAuth, requireExhibitorBusinessAccess);

type LeadWritePermission = "lead:capture" | "lead:manage";

/**
 * Serialize exhibitor lead writes against membership changes. Membership
 * mutation routes take this same business-row lock before changing roles or
 * status, so authorization is re-read immediately before the lead mutation.
 */
async function withExhibitorLeadPermission<T>(
  user: User,
  businessId: string,
  permission: LeadWritePermission,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T | null> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${businessId} FOR UPDATE`;

    if (!isPlatformAdmin(user)) {
      const membership = await tx.exhibitorMembership.findFirst({
        where: {
          exhibitorBusinessId: businessId,
          userId: user.id,
          status: "active",
          business: { suspended: false },
        },
        select: { role: true },
      });
      if (!membership || !can(exhibitorRoleToRole(membership.role), permission)) return null;
    }

    return operation(tx);
  });
}

const leadInclude = {
  exhibitionExhibitor: { include: { exhibition: { select: { id: true, name: true, city: true } }, business: { select: { id: true, companyName: true } } } },
  ticketBooking: { select: { id: true, attendeeName: true, attendeeEmail: true, attendeePhone: true } },
  capturedByUser: { select: { id: true, fullName: true, email: true } },
  assignedToUser: { select: { id: true, fullName: true, email: true } },
} satisfies Prisma.LeadInclude;

const listQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z.enum(["new", "contacted", "interested", "negotiation", "converted", "lost"]).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  exhibitionId: z.string().optional(),
  assignedToUserId: z.string().optional(),
});

function buildScopedWhere(businessIds: string[], query: z.infer<typeof listQuerySchema>): Prisma.LeadWhereInput {
  return {
    exhibitionExhibitor: {
      exhibitorBusinessId: { in: businessIds },
      ...(query.exhibitionId ? { exhibitionId: query.exhibitionId } : {}),
    },
    ...(query.status ? { status: query.status } : {}),
    ...(query.priority ? { priority: query.priority } : {}),
    ...(query.assignedToUserId ? { assignedToUserId: query.assignedToUserId } : {}),
    ...(query.search
      ? {
          OR: [
            { visitorName: { contains: query.search, mode: "insensitive" } },
            { visitorEmail: { contains: query.search, mode: "insensitive" } },
            { visitorPhone: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

/**
 * Serialize private lead reads/exports against exhibitor membership changes.
 * Membership mutation routes lock the same business rows. Rechecking the
 * caller's role after acquiring those locks prevents a stale permission
 * snapshot from exposing visitor PII after revocation or demotion.
 */
async function withExhibitorLeadReadPermission<T>(
  user: User,
  permission: "lead:view" | "lead:export",
  operation: (tx: Prisma.TransactionClient, businessIds: string[]) => Promise<T>,
): Promise<T | null> {
  const initiallyAuthorizedIds = await exhibitorBusinessIdsWithPermission(user, permission);
  if (initiallyAuthorizedIds.length === 0) return null;

  return prisma.$transaction(async (tx) => {
    const businessIds = [...new Set(initiallyAuthorizedIds)].sort();

    if (!isPlatformAdmin(user)) {
      await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" IN (${Prisma.join(businessIds)}) ORDER BY "id" FOR UPDATE`;
      const currentMemberships = await tx.exhibitorMembership.findMany({
        where: {
          exhibitorBusinessId: { in: businessIds },
          userId: user.id,
          status: "active",
          business: { suspended: false },
        },
        select: { exhibitorBusinessId: true, role: true },
      });
      const currentIds = currentMemberships
        .filter((membership) => can(exhibitorRoleToRole(membership.role), permission))
        .map((membership) => membership.exhibitorBusinessId);
      return currentIds.length ? operation(tx, currentIds) : null;
    }

    return operation(tx, businessIds);
  });
}

const paginatedLeadListSchema = listQuerySchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/**
 * The X-Exhibitor-Business-Id header narrows a list or export to the business picked in the selector (as the
 * analytics route does); without it the caller's businesses are all included, as before.
 */
function narrowToRequestedBusiness(businessIds: string[], requested: string | undefined): string[] | "not-found" {
  if (!requested) return businessIds;
  return businessIds.includes(requested) ? [requested] : "not-found";
}

router.get("/", async (req, res) => {
  const parsed = paginatedLeadListSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const { page, pageSize, ...filters } = parsed.data;
  const requested = req.get("X-Exhibitor-Business-Id")?.trim() || undefined;
  const result = await withExhibitorLeadReadPermission(req.user!, "lead:view", async (tx, authorizedIds) => {
    const businessIds = narrowToRequestedBusiness(authorizedIds, requested);
    if (businessIds === "not-found") return "not-found" as const;
    const where = buildScopedWhere(businessIds, filters);
    const [total, leads] = await Promise.all([
      tx.lead.count({ where }),
      tx.lead.findMany({
        where,
        include: leadInclude,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { leads, pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  });

  if (result === "not-found") return res.status(404).json({ error: "Exhibitor business not found" });
  res.json(result ?? { leads: [], pagination: { page, pageSize, total: 0, totalPages: 0 } });
});

router.get("/export", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const requested = req.get("X-Exhibitor-Business-Id")?.trim() || undefined;
  const leads = await withExhibitorLeadReadPermission(req.user!, "lead:export", async (tx, authorizedIds) => {
    const businessIds = narrowToRequestedBusiness(authorizedIds, requested);
    if (businessIds === "not-found") return "not-found" as const;
    return tx.lead.findMany({
      where: buildScopedWhere(businessIds, parsed.data),
      include: leadInclude,
      orderBy: { createdAt: "desc" },
    });
  });
  if (leads === null) return res.status(403).json({ error: "You do not have permission to export leads" });
  if (leads === "not-found") return res.status(404).json({ error: "Exhibitor business not found" });

  const header = ["Name", "Email", "Phone", "Exhibition", "Status", "Priority", "Assigned To", "Follow-up Date", "Notes", "Captured At"];
  const escape = escapeCsvCell;
  const rows = leads.map((l) =>
    [
      l.visitorName ?? l.ticketBooking?.attendeeName ?? "",
      l.visitorEmail ?? l.ticketBooking?.attendeeEmail ?? "",
      l.visitorPhone ?? l.ticketBooking?.attendeePhone ?? "",
      l.exhibitionExhibitor.exhibition.name,
      l.status,
      l.priority,
      l.assignedToUser?.fullName ?? l.assignedToUser?.email ?? "",
      l.followUpDate ? new Date(l.followUpDate).toISOString().slice(0, 10) : "",
      l.notes ?? "",
      new Date(l.capturedAt).toISOString(),
    ]
      .map(escape)
      .join(",")
  );
  const csv = [header.map(escape).join(","), ...rows].join("\n");

  await logAudit({ actorUserId: req.user!.id, action: "lead.exported", entityType: "Lead", metadata: { count: leads.length } });

  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", `attachment; filename="leads-${Date.now()}.csv"`);
  res.send(csv);
});

const analyticsQuerySchema = z.object({
  from: dateString.optional(),
  to: dateString.optional(),
}).refine(
  (range) => !range.from || !range.to || range.from <= range.to,
  { message: "'from' must be on or before 'to'", path: ["to"] },
);

router.get("/analytics", async (req, res) => {
  const parsed = analyticsQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  // Resolve the selected business only after membership has been revalidated
  // under the same business-row lock used by membership mutations. Execute the
  // aggregates on that transaction client so revocation cannot race the read.
  const result = await withExhibitorLeadReadPermission(req.user!, "lead:view", async (tx, businessIds) => {
    const selection = resolveActiveBusinessSelection(
      businessIds,
      req.get("X-Exhibitor-Business-Id")?.trim()
    );
    if ("error" in selection) {
      return { kind: "selection-error" as const, status: selection.status, error: selection.error };
    }
    if (!selection.businessId) return { kind: "no-business" as const };

    const analytics = await getExhibitorAnalytics(
      selection.businessId,
      {
        from: parsed.data.from ? new Date(parsed.data.from) : undefined,
        to: parsed.data.to ? new Date(parsed.data.to) : undefined,
      },
      tx,
    );
    return { kind: "success" as const, analytics };
  });

  if (!result) return res.status(403).json({ error: "You do not have permission to view lead analytics" });
  if (result.kind === "selection-error") return res.status(result.status).json({ error: result.error });
  if (result.kind === "no-business") {
    return res.status(403).json({ error: "You do not have permission to view lead analytics" });
  }
  res.json(result.analytics);
});

router.get("/:id", async (req, res) => {
  const parsed = listQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const lead = await withExhibitorLeadReadPermission(req.user!, "lead:view", (tx, businessIds) =>
    tx.lead.findFirst({
      where: { ...buildScopedWhere(businessIds, parsed.data), id: req.params.id },
      include: leadInclude,
    }),
  );
  if (!lead) return res.status(404).json({ error: "Lead not found" });
  res.json({ lead });
});

// -------- Capture a lead (scan a visitor's ticket, or manual entry) --------

const captureSchema = z
  .object({
    exhibitionExhibitorId: z.string(),
    ticketBookingId: z.string().optional(),
    visitorName: z.string().optional(),
    visitorEmail: z.string().email().optional(),
    visitorPhone: z.string().optional(),
    source: z.enum(["qr_scan", "manual"]).default("manual"),
    notes: z.string().optional(),
    priority: z.enum(["low", "medium", "high"]).optional(),
  })
  .refine((d) => d.ticketBookingId || d.visitorName || d.visitorEmail || d.visitorPhone, {
    message: "Provide a ticket to scan or at least one visitor contact detail",
  });

router.post("/", leadMutationRateLimit, async (req, res) => {
  const businessIds = await exhibitorBusinessIdsWithPermission(req.user!, "lead:capture");
  if (businessIds.length === 0) {
    return res.status(403).json({ error: "You do not have permission to capture leads" });
  }

  const parsed = captureSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const participation = await prisma.exhibitionExhibitor.findFirst({
    where: { id: parsed.data.exhibitionExhibitorId, exhibitorBusinessId: { in: businessIds }, status: "confirmed" },
  });
  if (!participation) {
    return res.status(404).json({ error: "No confirmed participation found for this exhibitor at this exhibition" });
  }

  let visitorName = parsed.data.visitorName;
  let visitorEmail = parsed.data.visitorEmail;
  let visitorPhone = parsed.data.visitorPhone;

  // Ticket-linked captures are revalidated and their attendee PII is read
  // inside the protected transaction below. A preflight read here would allow
  // stale attendee details (or a ticket that became unpaid) to be captured.
  if (parsed.data.ticketBookingId) {
    const ticketExists = await prisma.ticketBooking.findFirst({
      where: { id: parsed.data.ticketBookingId, exhibitionId: participation.exhibitionId },
      select: { id: true },
    });
    if (!ticketExists) {
      return res.status(404).json({ error: "No ticket found for this exhibition with that code" });
    }
  }

  // Revalidate both the caller's membership and the participation inside
  // the same transaction as the write. Ticket-linked captures retain their
  // advisory lock so concurrent scans still produce at most one lead.
  const captureResult = await withExhibitorLeadPermission(
    req.user!,
    participation.exhibitorBusinessId,
    "lead:capture",
    async (tx) => {
      const currentParticipation = await tx.exhibitionExhibitor.findFirst({
        where: {
          id: participation.id,
          exhibitorBusinessId: participation.exhibitorBusinessId,
          status: "confirmed",
        },
        select: { id: true },
      });
      if (!currentParticipation) return { kind: "not_found" as const };

      if (parsed.data.ticketBookingId) {
        await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtext(${participation.id}), hashtext(${parsed.data.ticketBookingId!}))`;
        const currentBooking = await tx.ticketBooking.findFirst({
          where: {
            id: parsed.data.ticketBookingId,
            exhibitionId: participation.exhibitionId,
            paymentStatus: "paid",
          },
          select: { id: true, attendeeName: true, attendeeEmail: true, attendeePhone: true },
        });
        if (!currentBooking) return { kind: "not_found" as const };
        visitorName = parsed.data.visitorName ?? currentBooking.attendeeName ?? undefined;
        visitorEmail = parsed.data.visitorEmail ?? currentBooking.attendeeEmail ?? undefined;
        visitorPhone = parsed.data.visitorPhone ?? currentBooking.attendeePhone ?? undefined;
        const existingLead = await tx.lead.findFirst({
          where: {
            exhibitionExhibitorId: participation.id,
            ticketBookingId: parsed.data.ticketBookingId,
          },
          include: leadInclude,
        });
        if (existingLead) return { kind: "duplicate" as const };
      }

      // One lead per visitor per exhibitor. Manual captures have no ticket to key on, so match on the
      // visitor's email (case-insensitive) or phone (digits only). The advisory lock makes concurrent
      // identical captures serialise so only one of them creates the lead.
      const emailKey = visitorEmail?.trim().toLowerCase() || null;
      const phoneKey = visitorPhone?.replace(/\D/g, "") || null;
      if (emailKey || phoneKey) {
        await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtext(${participation.id}), hashtext(${`visitor:${emailKey ?? ""}:${phoneKey ?? ""}`}))`;
        const sameVisitor = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "leads"
          WHERE "exhibitionExhibitorId" = ${participation.id}
            AND (
              (${emailKey}::text IS NOT NULL AND lower("visitorEmail") = ${emailKey}::text)
              OR (${phoneKey}::text IS NOT NULL AND regexp_replace(coalesce("visitorPhone", ''), '\\D', '', 'g') = ${phoneKey}::text)
            )
          LIMIT 1`;
        if (sameVisitor.length > 0) return { kind: "duplicate" as const };
      }

      const lead = await tx.lead.create({
        data: {
          exhibitionExhibitorId: participation.id,
          ticketBookingId: parsed.data.ticketBookingId,
          visitorName,
          visitorEmail,
          visitorPhone,
          source: parsed.data.source,
          notes: parsed.data.notes,
          priority: parsed.data.priority,
          capturedByUserId: req.user!.id,
        },
        include: leadInclude,
      });
      return { kind: "created" as const, lead };
    },
  );

  if (!captureResult) {
    return res.status(404).json({ error: "Exhibitor business access changed. Refresh and try again." });
  }
  if (captureResult.kind === "not_found") {
    return res.status(404).json({ error: "Confirmed participation or paid ticket not found" });
  }
  if (captureResult.kind === "duplicate") {
    return res.status(409).json({
      error: "This visitor has already been captured as a lead for this exhibition",
    });
  }
  const lead = captureResult.lead;

  await logAudit({
    actorUserId: req.user!.id,
    action: "lead.captured",
    entityType: "Lead",
    entityId: lead.id,
    metadata: { exhibitionExhibitorId: participation.id, source: parsed.data.source },
  });

  res.status(201).json({ lead });
});

// -------- Update a lead: status, priority, notes, assignment, follow-up --------

const updateSchema = z.object({
  status: z.enum(["new", "contacted", "interested", "negotiation", "converted", "lost"]).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  notes: z.string().nullable().optional(),
  followUpDate: dateString.nullable().optional(),
  assignedToUserId: z.string().nullable().optional(),
});

router.patch("/:id", leadMutationRateLimit, async (req, res) => {
  const businessIds = await exhibitorBusinessIdsWithPermission(req.user!, "lead:manage");
  const existing = businessIds.length
    ? await prisma.lead.findFirst({
        where: { id: req.params.id, exhibitionExhibitor: { exhibitorBusinessId: { in: businessIds } } },
        include: { exhibitionExhibitor: true },
      })
    : null;
  if (!existing) return res.status(404).json({ error: "Lead not found" });

  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const businessId = existing.exhibitionExhibitor.exhibitorBusinessId;
  const updateResult = await withExhibitorLeadPermission(
    req.user!,
    businessId,
    "lead:manage",
    async (tx) => {
      const current = await tx.lead.findFirst({
        where: { id: existing.id, exhibitionExhibitor: { exhibitorBusinessId: businessId } },
        include: { exhibitionExhibitor: true },
      });
      if (!current) return { kind: "not_found" as const };

      if (parsed.data.assignedToUserId) {
        const member = await tx.exhibitorMembership.findFirst({
          where: {
            userId: parsed.data.assignedToUserId,
            exhibitorBusinessId: businessId,
            status: "active",
            business: { suspended: false },
          },
          select: { id: true },
        });
        if (!member) return { kind: "invalid_assignee" as const };
      }

      const lead = await tx.lead.update({
        where: { id: current.id },
        data: {
          status: parsed.data.status,
          priority: parsed.data.priority,
          notes: parsed.data.notes === null ? null : parsed.data.notes,
          followUpDate: parsed.data.followUpDate === undefined ? undefined : parsed.data.followUpDate ? new Date(parsed.data.followUpDate) : null,
          assignedToUserId: parsed.data.assignedToUserId === undefined ? undefined : parsed.data.assignedToUserId,
        },
        include: leadInclude,
      });
      return { kind: "updated" as const, lead, current };
    },
  );

  if (!updateResult || updateResult.kind === "not_found") {
    return res.status(404).json({ error: "Lead not found" });
  }
  if (updateResult.kind === "invalid_assignee") {
    return res.status(400).json({ error: "Can only assign leads to an active member of this exhibitor business" });
  }
  const { lead } = updateResult;

  if (parsed.data.status && parsed.data.status !== updateResult.current.status) {
    await logAudit({
      actorUserId: req.user!.id,
      action: "lead.status_changed",
      entityType: "Lead",
      entityId: lead.id,
      metadata: { from: updateResult.current.status, to: parsed.data.status },
    });
  }
  if (parsed.data.assignedToUserId !== undefined && parsed.data.assignedToUserId !== updateResult.current.assignedToUserId) {
    await logAudit({
      actorUserId: req.user!.id,
      action: "lead.assigned",
      entityType: "Lead",
      entityId: lead.id,
      metadata: { assignedToUserId: parsed.data.assignedToUserId },
    });
  }

  res.json({ lead });
});

export default router;
