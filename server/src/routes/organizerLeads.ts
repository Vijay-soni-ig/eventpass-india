import { Router } from "express";
import { periodOf, periodQuery } from "../lib/reportPeriod";
import { z } from "zod";
import type { User } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { requireAuth, requireOrganizerAccess } from "../middleware/auth";
import { organizerIdsWithPermission } from "../lib/access";
import { logAudit } from "../lib/audit";
import { parseVisitorScope, visitorEventOptions } from "../lib/organizerVisitors";
import { LEAD_PAGE_SIZE, LEAD_VIEWS, MAX_LEAD_EXPORT_ROWS, buildLeadsCsv, countLeads, leadAnalytics, listLeads, type LeadFilters } from "../lib/organizerLeadList";

const router = Router();

router.use(requireAuth, requireOrganizerAccess);

// Organizer-scoped lead reads: one paged list of every Event lead captured at the organizer's events and
// exhibitions (old exhibition leads were moved into `event_leads`, see lib/legacyLeadConversion.ts), its CSV
// export, aggregate analytics and an Event lead's detail. Read-only for the organizer; scoped by
// organizerIdsWithPermission, so an exhibitor's own lead access is untouched.

// Aggregate lead analytics across every event and exhibition the caller's organizer
// runs — never a single exhibitor's lead details (that stays exhibitor-only
// via /api/event-leads). Scoped strictly to organizers the caller has
// lead:analytics on; an exhibitionId filter narrows further but can never
// widen past that tenant boundary.
router.get("/analytics", async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "lead:analytics");
  if (organizerIds.length === 0) {
    return res.status(403).json({ error: "You do not have permission to view lead analytics" });
  }
  // `?event=event:<id>|exhibition:<id>` like the Leads list; the older `?exhibitionId=` still works.
  const rawEvent = typeof req.query.event === "string" ? req.query.event
    : typeof req.query.exhibitionId === "string" ? `exhibition:${req.query.exhibitionId}` : undefined;
  const scope = parseVisitorScope(rawEvent);
  if (scope === "invalid") return res.status(400).json({ error: "Unknown event" });
  const dates = z.object(periodQuery).safeParse(req.query);
  if (!dates.success) return res.status(400).json({ error: dates.error.issues[0].message });
  const [analytics, events] = await Promise.all([leadAnalytics({ organizerIds, scope, period: periodOf(dates.data) }), visitorEventOptions(organizerIds)]);
  return res.json({ ...analytics, events });
});

// ---------------------------------------------------------------------------
// One list of every lead captured at the organizer's events and exhibitions
// (`event_leads`), paged on the server.
// ---------------------------------------------------------------------------

const overviewQuery = z.object({
  event: z.string().max(80).optional(),
  view: z.enum(LEAD_VIEWS).default("all"),
  ...periodQuery,
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});

async function overviewFilters(user: User, permission: "lead:view" | "lead:export", query: unknown) {
  const parsed = overviewQuery.safeParse(query);
  if (!parsed.success) return { error: parsed.error.issues[0].message } as const;
  const scope = parseVisitorScope(parsed.data.event);
  if (scope === "invalid") return { error: "Unknown event" } as const;
  const organizerIds = await organizerIdsWithPermission(user, permission);
  const filters: LeadFilters = { organizerIds, scope, search: parsed.data.search, view: parsed.data.view, period: periodOf(parsed.data) };
  return { filters, page: parsed.data.page } as const;
}

router.get("/overview", async (req, res) => {
  const result = await overviewFilters(req.user!, "lead:view", req.query);
  if ("error" in result) return res.status(400).json({ error: result.error });
  const { filters, page } = result;
  if (filters.organizerIds.length === 0) return res.status(403).json({ error: "You do not have permission to view leads" });
  const [events, counts] = await Promise.all([visitorEventOptions(filters.organizerIds), countLeads(filters)]);
  const total = counts[filters.view];
  const current = Math.min(page, Math.max(1, Math.ceil(total / LEAD_PAGE_SIZE)));
  const leads = await listLeads(filters, { skip: (current - 1) * LEAD_PAGE_SIZE, take: LEAD_PAGE_SIZE });
  return res.json({ events, counts, total, page: current, pageSize: LEAD_PAGE_SIZE, leads });
});

router.get("/overview/export", async (req, res) => {
  const result = await overviewFilters(req.user!, "lead:export", req.query);
  if ("error" in result) return res.status(400).json({ error: result.error });
  const { filters } = result;
  if (filters.organizerIds.length === 0) return res.status(403).json({ error: "You do not have permission to export leads" });
  const counts = await countLeads(filters);
  if (counts[filters.view] > MAX_LEAD_EXPORT_ROWS) {
    return res.status(413).json({ error: `Export is limited to ${MAX_LEAD_EXPORT_ROWS.toLocaleString("en-US")} leads. Pick one event or a status and try again.` });
  }
  const { csv, count } = await buildLeadsCsv(filters);
  await logAudit({ actorUserId: req.user!.id, action: "lead.exported_by_organizer", entityType: "Lead", metadata: { count, view: filters.view, event: req.query.event ?? null, search: filters.search ?? null } });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`);
  return res.send(csv);
});

/** An event lead, shaped like an exhibition lead so the detail page shows either. */
router.get("/event/:id", async (req, res) => {
  const organizerIds = await organizerIdsWithPermission(req.user!, "lead:view");
  if (organizerIds.length === 0) return res.status(403).json({ error: "You do not have permission to view leads" });
  const lead = await prisma.eventLead.findFirst({
    where: { id: req.params.id, archivedAt: null, event: { organizerId: { in: organizerIds }, archivedAt: null } },
    include: {
      event: { select: { id: true, title: true, exhibition: { select: { id: true, name: true } } } },
      exhibitorBusiness: { select: { id: true, companyName: true } },
      capturedByUser: { select: { id: true, fullName: true, email: true } },
      assignedToUser: { select: { id: true, fullName: true, email: true } },
    },
  });
  if (!lead) return res.status(404).json({ error: "Lead not found" });
  return res.json({
    lead: {
      id: lead.id,
      visitorName: lead.visitorName,
      visitorEmail: lead.visitorEmail,
      visitorPhone: lead.visitorPhone,
      companyName: lead.companyName,
      status: lead.status.toLowerCase(),
      priority: lead.priority.toLowerCase(),
      notes: lead.notes,
      capturedAt: lead.capturedAt,
      capturedByUser: lead.capturedByUser,
      assignedToUser: lead.assignedToUser,
      ticketBooking: null,
      exhibitionExhibitor: {
        exhibition: { id: lead.event.exhibition?.id ?? lead.event.id, name: lead.event.exhibition?.name ?? lead.event.title },
        business: { id: lead.exhibitorBusiness?.id ?? null, companyName: lead.exhibitorBusiness?.companyName ?? null },
      },
    },
  });
});

export default router;
