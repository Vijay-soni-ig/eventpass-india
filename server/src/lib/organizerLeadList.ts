import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { escapeCsvCell } from "./csv";
import type { VisitorScope } from "./organizerVisitors";

/**
 * The organizer's Leads list: every lead exhibitors captured at their events.
 *
 * Two sources feed it. Exhibitors at exhibitions capture `leads` through
 * /api/leads (tied to their exhibition participation); event lead capture
 * writes `event_leads` through /api/event-leads. Both are read through one
 * UNION so the list can be filtered, counted and paged in the database. An
 * event lead on an exhibition's linked event belongs to that exhibition.
 */

export const LEAD_PAGE_SIZE = 25;
export const MAX_LEAD_EXPORT_ROWS = 10000;

export const LEAD_VIEWS = ["all", "new", "in_progress", "converted", "lost"] as const;
export type LeadView = (typeof LEAD_VIEWS)[number];

export type LeadFilters = {
  organizerIds: string[];
  scope: VisitorScope;
  search?: string;
  view: LeadView;
};

export type OrganizerLeadRow = {
  id: string;
  source: "exhibition_lead" | "event_lead";
  eventId: string | null;
  exhibitionId: string | null;
  eventName: string;
  exhibitorName: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  status: string;
  priority: string;
  capturedAt: Date;
};

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

function leadsSource(organizerIds: string[]) {
  const organizers = Prisma.join(organizerIds);
  return Prisma.sql`
    SELECT l.id,
           'exhibition_lead'::text AS source,
           x."eventId" AS "eventId",
           x.id AS "exhibitionId",
           x.name AS "eventName",
           b."companyName" AS "exhibitorName",
           b.id AS "exhibitorBusinessId",
           COALESCE(l."visitorName", tb."attendeeName") AS name,
           COALESCE(l."visitorEmail", tb."attendeeEmail") AS email,
           COALESCE(l."visitorPhone", tb."attendeePhone") AS phone,
           NULL::text AS company,
           l.status::text AS status,
           l.priority::text AS priority,
           l."capturedAt" AS "capturedAt"
      FROM leads l
      JOIN exhibition_exhibitors ee ON ee.id = l."exhibitionExhibitorId"
      JOIN exhibitions x ON x.id = ee."exhibitionId"
      JOIN exhibitor_businesses b ON b.id = ee."exhibitorBusinessId"
      LEFT JOIN ticket_bookings tb ON tb.id = l."ticketBookingId"
      LEFT JOIN events xe ON xe.id = x."eventId"
     WHERE x."organizerId" IN (${organizers})
       AND (x."eventId" IS NULL OR xe."archivedAt" IS NULL)
    UNION ALL
    SELECT l.id,
           'event_lead'::text AS source,
           e.id AS "eventId",
           ex.id AS "exhibitionId",
           COALESCE(ex.name, e.title) AS "eventName",
           b."companyName" AS "exhibitorName",
           b.id AS "exhibitorBusinessId",
           l."visitorName" AS name,
           l."visitorEmail" AS email,
           l."visitorPhone" AS phone,
           l."companyName" AS company,
           lower(l.status::text) AS status,
           lower(l.priority::text) AS priority,
           l."capturedAt" AS "capturedAt"
      FROM event_leads l
      JOIN events e ON e.id = l."eventId"
      LEFT JOIN exhibitions ex ON ex."eventId" = e.id
      LEFT JOIN exhibitor_businesses b ON b.id = l."exhibitorBusinessId"
     WHERE e."organizerId" IN (${organizers})
       AND e."archivedAt" IS NULL
       AND l."archivedAt" IS NULL
       AND l.status <> 'ARCHIVED'
  `;
}

function scopeCondition(scope: VisitorScope) {
  if (!scope) return Prisma.sql`TRUE`;
  return scope.kind === "event" ? Prisma.sql`v."eventId" = ${scope.id}` : Prisma.sql`v."exhibitionId" = ${scope.id}`;
}

function searchCondition(search: string | undefined) {
  const term = search?.trim();
  if (!term) return Prisma.sql`TRUE`;
  const pattern = `%${escapeLike(term)}%`;
  return Prisma.sql`(
    v.name ILIKE ${pattern} OR v.email ILIKE ${pattern} OR v.phone ILIKE ${pattern}
    OR v.company ILIKE ${pattern} OR v."exhibitorName" ILIKE ${pattern}
  )`;
}

const IN_PROGRESS = ["contacted", "interested", "qualified", "negotiation"];

function viewCondition(view: LeadView) {
  if (view === "new") return Prisma.sql`v.status = 'new'`;
  if (view === "in_progress") return Prisma.sql`v.status IN (${Prisma.join(IN_PROGRESS)})`;
  if (view === "converted") return Prisma.sql`v.status = 'converted'`;
  if (view === "lost") return Prisma.sql`v.status = 'lost'`;
  return Prisma.sql`TRUE`;
}

function filteredLeads(filters: LeadFilters, withView: boolean) {
  return Prisma.sql`
    SELECT v.* FROM (${leadsSource(filters.organizerIds)}) v
     WHERE ${scopeCondition(filters.scope)}
       AND ${searchCondition(filters.search)}
       AND ${withView ? viewCondition(filters.view) : Prisma.sql`TRUE`}
  `;
}

/** Tile counts for the chosen event and search; they ignore the tile that is selected. */
export async function countLeads(filters: LeadFilters): Promise<Record<LeadView, number>> {
  const rows = await prisma.$queryRaw<Array<{ status: string; count: bigint }>>`
    SELECT f.status, count(*) AS count FROM (${filteredLeads(filters, false)}) f GROUP BY f.status
  `;
  const counts: Record<LeadView, number> = { all: 0, new: 0, in_progress: 0, converted: 0, lost: 0 };
  for (const row of rows) {
    const count = Number(row.count);
    counts.all += count;
    if (row.status === "new") counts.new += count;
    else if (IN_PROGRESS.includes(row.status)) counts.in_progress += count;
    else if (row.status === "converted") counts.converted += count;
    else if (row.status === "lost") counts.lost += count;
  }
  return counts;
}

export async function listLeads(filters: LeadFilters, options: { skip: number; take: number }): Promise<OrganizerLeadRow[]> {
  return prisma.$queryRaw<OrganizerLeadRow[]>`
    ${filteredLeads(filters, true)}
    ORDER BY "capturedAt" DESC, id DESC
    OFFSET ${options.skip} LIMIT ${options.take}
  `;
}

const UTF8_BOM = String.fromCharCode(0xfeff);
const HEADER = ["Name", "Email", "Phone", "Company", "Event", "Exhibitor", "Status", "Priority", "Captured At"];

/** The filtered list as an Excel-friendly CSV (BOM, formula-injection-safe cells). */
export async function buildLeadsCsv(filters: LeadFilters) {
  const rows = await listLeads(filters, { skip: 0, take: MAX_LEAD_EXPORT_ROWS });
  const lines = rows.map((row) => [
    row.name ?? "",
    row.email ?? "",
    row.phone ?? "",
    row.company ?? "",
    row.eventName,
    row.exhibitorName ?? "",
    row.status,
    row.priority,
    new Date(row.capturedAt).toISOString(),
  ].map(escapeCsvCell).join(","));
  return { csv: UTF8_BOM + [HEADER.map(escapeCsvCell).join(","), ...lines].join("\n"), count: rows.length };
}

export type LeadAnalyticsResult = {
  totalLeads: number;
  byStatus: Record<string, number>;
  byExhibitor: Array<{ exhibitorBusinessId: string; name: string; count: number; converted: number }>;
  byDay: Array<{ date: string; count: number }>;
  /** Converted out of leads that reached an outcome (converted or lost). */
  conversionRate: number;
};

/**
 * Lead analytics over the same leads the list shows: exhibition leads and event lead capture, without archived
 * events or leads. Days are counted in India time, where the events run.
 */
export async function leadAnalytics(filters: Omit<LeadFilters, "view" | "search">): Promise<LeadAnalyticsResult> {
  const source = filteredLeads({ ...filters, view: "all" }, false);
  const [statusRows, exhibitorRows, dayRows] = await Promise.all([
    prisma.$queryRaw<Array<{ status: string; count: bigint }>>`SELECT f.status, count(*) AS count FROM (${source}) f GROUP BY f.status`,
    prisma.$queryRaw<Array<{ id: string | null; name: string | null; count: bigint; converted: bigint }>>`
      SELECT f."exhibitorBusinessId" AS id, max(f."exhibitorName") AS name, count(*) AS count,
             count(*) FILTER (WHERE f.status = 'converted') AS converted
        FROM (${source}) f GROUP BY f."exhibitorBusinessId" ORDER BY count(*) DESC
    `,
    prisma.$queryRaw<Array<{ day: string; count: bigint }>>`
      SELECT to_char((f."capturedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day, count(*) AS count
        FROM (${source}) f GROUP BY 1 ORDER BY 1
    `,
  ]);
  const byStatus: Record<string, number> = {};
  for (const row of statusRows) byStatus[row.status] = Number(row.count);
  const totalLeads = Object.values(byStatus).reduce((sum, n) => sum + n, 0);
  const converted = byStatus.converted ?? 0;
  const closed = converted + (byStatus.lost ?? 0);
  return {
    totalLeads,
    byStatus,
    byExhibitor: exhibitorRows.map((row) => ({
      exhibitorBusinessId: row.id ?? "none",
      name: row.name ?? (row.id ? "Unnamed business" : "No exhibitor"),
      count: Number(row.count),
      converted: Number(row.converted),
    })),
    byDay: dayRows.map((row) => ({ date: row.day, count: Number(row.count) })),
    conversionRate: closed > 0 ? converted / closed : 0,
  };
}
