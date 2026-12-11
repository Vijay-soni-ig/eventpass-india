import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { escapeCsvCell } from "./csv";
import { organizerSalesTotals, salesOf } from "./platformSalesTotals";

/**
 * The platform Reports screen, counted in the database over every row. The
 * list endpoints the screen used before return a page or the latest few
 * hundred rows, so counts taken from them stopped being true as the platform grew.
 */

export type ReportRange = { from: Date; to: Date };

export const REPORT_EXPORTS = ["payments", "organizers", "exhibitors", "visitors", "subscriptions", "activity"] as const;
export type ReportExport = (typeof REPORT_EXPORTS)[number];

/** Above this many rows an export is refused; narrow the period instead. */
export const MAX_REPORT_EXPORT_ROWS = 50_000;

const n = (value: bigint | number | null | undefined) => Number(value ?? 0);

/** Who counts as a visitor on the platform: anyone who bought through either checkout. */
const VISITOR_USERS = Prisma.sql`
  SELECT DISTINCT b."buyerUserId" AS user_id FROM ticket_bookings b WHERE b."buyerUserId" IS NOT NULL
  UNION
  SELECT DISTINCT o."userId" FROM event_ticket_orders o
`;

export async function reportSummary(range: ReportRange) {
  const { from, to } = range;
  const [payments, organizers, exhibitors, visitors, activityTotal, activityTop] = await Promise.all([
    prisma.$queryRaw<Array<Record<string, bigint>>>`
      SELECT COUNT(*) AS total,
             COUNT(*) FILTER (WHERE status = 'paid') AS paid,
             COUNT(*) FILTER (WHERE status IN ('created', 'pending')) AS pending,
             COUNT(*) FILTER (WHERE status = 'failed') AS failed,
             COUNT(*) FILTER (WHERE status IN ('refunded', 'partially_refunded')) AS refunded,
             COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled
        FROM payments WHERE "createdAt" >= ${from} AND "createdAt" <= ${to}
    `,
    prisma.$queryRaw<Array<Record<string, bigint>>>`
      SELECT COUNT(*) AS total,
             COUNT(*) FILTER (WHERE NOT suspended) AS active,
             COUNT(*) FILTER (WHERE suspended) AS suspended,
             COUNT(*) FILTER (WHERE "createdAt" >= ${from} AND "createdAt" <= ${to}) AS new_in_period
        FROM organizers
    `,
    prisma.$queryRaw<Array<Record<string, bigint>>>`
      SELECT COUNT(*) AS total,
             COUNT(*) FILTER (WHERE "kycStatus" = 'verified') AS verified,
             COUNT(*) FILTER (WHERE "kycStatus" = 'pending') AS pending,
             COUNT(*) FILTER (WHERE "createdAt" >= ${from} AND "createdAt" <= ${to}) AS new_in_period
        FROM exhibitor_businesses
    `,
    prisma.$queryRaw<Array<Record<string, bigint>>>`
      WITH visitor_users AS (${VISITOR_USERS})
      SELECT (SELECT COUNT(*) FROM visitor_users) AS total,
             (SELECT COUNT(*) FROM visitor_users v JOIN users u ON u.id = v.user_id
               WHERE u."createdAt" >= ${from} AND u."createdAt" <= ${to}) AS new_in_period,
             (SELECT COALESCE(SUM(b.quantity), 0) FROM ticket_bookings b WHERE b."buyerUserId" IS NOT NULL)
             + (SELECT COALESCE(SUM(o.quantity), 0) FROM event_ticket_orders o) AS tickets
    `,
    prisma.auditLog.count({ where: { createdAt: { gte: from, lte: to } } }),
    prisma.$queryRaw<Array<{ area: string; count: bigint }>>`
      SELECT split_part(action, '.', 1) AS area, COUNT(*) AS count
        FROM audit_logs WHERE "createdAt" >= ${from} AND "createdAt" <= ${to}
       GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 4
    `,
  ]);
  const p = payments[0];
  const o = organizers[0];
  const e = exhibitors[0];
  const v = visitors[0];
  return {
    payments: { total: n(p.total), paid: n(p.paid), pending: n(p.pending), failed: n(p.failed), refunded: n(p.refunded), cancelled: n(p.cancelled) },
    organizers: { total: n(o.total), active: n(o.active), suspended: n(o.suspended), newInPeriod: n(o.new_in_period) },
    exhibitors: { total: n(e.total), verified: n(e.verified), pending: n(e.pending), newInPeriod: n(e.new_in_period) },
    visitors: { total: n(v.total), newInPeriod: n(v.new_in_period), tickets: n(v.tickets) },
    activity: { total: activityTotal, byArea: activityTop.map((row) => ({ area: row.area, count: n(row.count) })) },
  };
}

type Csv = { header: string[]; rows: unknown[][] };

const iso = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString() : "");

async function paymentsCsv({ from, to }: ReportRange): Promise<Csv> {
  const rows = await prisma.$queryRaw<Array<{ id: string; for_name: string | null; amount: Prisma.Decimal; refunded: Prisma.Decimal; status: string; provider: string | null; created_at: Date }>>`
    SELECT p.id,
           COALESCE(tbx.name, sbx.name, evx.name, ev.title, pl.name || ' · ' || org.name, bev.title) AS for_name,
           p.amount, p."refundedAmount" AS refunded, p.status::text AS status, p.provider, p."createdAt" AS created_at
      FROM payments p
      LEFT JOIN ticket_bookings tb ON tb."paymentId" = p.id
      LEFT JOIN exhibitions tbx ON tbx.id = tb."exhibitionId"
      LEFT JOIN stall_bookings sb ON sb."paymentId" = p.id
      LEFT JOIN exhibitions sbx ON sbx.id = sb."exhibitionId"
      LEFT JOIN event_ticket_orders eo ON eo."paymentId" = p.id
      LEFT JOIN events ev ON ev.id = eo."eventId"
      LEFT JOIN exhibitions evx ON evx."eventId" = ev.id
      LEFT JOIN plan_purchases pp ON pp."paymentId" = p.id
      LEFT JOIN plans pl ON pl.id = pp."planId"
      LEFT JOIN organizers org ON org.id = pp."organizerId"
      LEFT JOIN homepage_banners hb ON hb."paymentId" = p.id
      LEFT JOIN events bev ON bev.id = hb."eventId"
     WHERE p."createdAt" >= ${from} AND p."createdAt" <= ${to}
     ORDER BY p."createdAt" DESC, p.id
     LIMIT ${MAX_REPORT_EXPORT_ROWS + 1}
  `;
  return {
    header: ["Payment ID", "For", "Amount", "Refunded", "Status", "Provider", "Date"],
    rows: rows.map((r) => [r.id, r.for_name ?? "", Number(r.amount).toFixed(2), Number(r.refunded).toFixed(2), r.status, r.provider ?? "", iso(r.created_at)]),
  };
}

async function organizersCsv(): Promise<Csv> {
  const rows = await prisma.$queryRaw<Array<{ id: string; name: string; kyc: string; suspended: boolean; created_at: Date; team: number }>>`
    SELECT o.id, o.name, o."kycStatus"::text AS kyc, o.suspended, o."createdAt" AS created_at,
           (SELECT COUNT(*) FROM organizer_memberships om WHERE om."organizerId" = o.id AND om.status = 'active')::int AS team
      FROM organizers o
     ORDER BY o."createdAt" DESC, o.id
     LIMIT ${MAX_REPORT_EXPORT_ROWS + 1}
  `;
  const totals = await organizerSalesTotals(rows.map((r) => r.id));
  return {
    header: ["Organizer", "Events", "Team", "KYC", "Status", "Joined"],
    rows: rows.map((r) => [r.name, salesOf(totals, r.id).events, r.team, r.kyc, r.suspended ? "suspended" : "active", iso(r.created_at)]),
  };
}

async function exhibitorsCsv(): Promise<Csv> {
  const rows = await prisma.$queryRaw<Array<{ company: string | null; owner: string; kyc: string; created_at: Date; participations: number }>>`
    SELECT b."companyName" AS company, COALESCE(u."fullName", u.email) AS owner, b."kycStatus"::text AS kyc, b."createdAt" AS created_at,
           ((SELECT COUNT(*) FROM exhibition_exhibitors ee WHERE ee."exhibitorBusinessId" = b.id)
            + (SELECT COUNT(*) FROM event_exhibitor_participations ep WHERE ep."exhibitorBusinessId" = b.id))::int AS participations
      FROM exhibitor_businesses b JOIN users u ON u.id = b."ownerId"
     ORDER BY b."createdAt" DESC, b.id
     LIMIT ${MAX_REPORT_EXPORT_ROWS + 1}
  `;
  return {
    header: ["Exhibitor", "Owner", "Participations", "KYC", "Registered"],
    rows: rows.map((r) => [r.company ?? "Unnamed business", r.owner, r.participations, r.kyc, iso(r.created_at)]),
  };
}

async function visitorsCsv(): Promise<Csv> {
  const rows = await prisma.$queryRaw<Array<{ name: string | null; email: string; created_at: Date; tickets: bigint }>>`
    WITH visitor_users AS (${VISITOR_USERS})
    SELECT u."fullName" AS name, u.email, u."createdAt" AS created_at,
           (SELECT COALESCE(SUM(b.quantity), 0) FROM ticket_bookings b WHERE b."buyerUserId" = u.id)
           + (SELECT COALESCE(SUM(o.quantity), 0) FROM event_ticket_orders o WHERE o."userId" = u.id) AS tickets
      FROM visitor_users v JOIN users u ON u.id = v.user_id
     ORDER BY u."createdAt" DESC, u.id
     LIMIT ${MAX_REPORT_EXPORT_ROWS + 1}
  `;
  return {
    header: ["Name", "Email", "Tickets", "Joined"],
    rows: rows.map((r) => [r.name ?? "", r.email, n(r.tickets), iso(r.created_at)]),
  };
}

async function subscriptionsCsv(): Promise<Csv> {
  const rows = await prisma.$queryRaw<Array<{ organizer: string; plan: string | null; status: string | null; price: Prisma.Decimal | null }>>`
    SELECT o.name AS organizer, ls.plan_name AS plan, ls.status, ls.price
      FROM organizers o
      LEFT JOIN LATERAL (
        SELECT s.status::text AS status, p.name AS plan_name, p.price
          FROM subscriptions s JOIN plans p ON p.id = s."planId"
         WHERE s."organizerId" = o.id
         ORDER BY s."createdAt" DESC LIMIT 1
      ) ls ON TRUE
     ORDER BY o."createdAt" DESC, o.id
     LIMIT ${MAX_REPORT_EXPORT_ROWS + 1}
  `;
  return {
    header: ["Organizer", "Plan", "Status", "Amount"],
    rows: rows.map((r) => [r.organizer, r.plan ?? "", r.status ?? "no plan", r.price === null ? "0.00" : Number(r.price).toFixed(2)]),
  };
}

async function activityCsv({ from, to }: ReportRange): Promise<Csv> {
  const rows = await prisma.auditLog.findMany({
    where: { createdAt: { gte: from, lte: to } },
    select: { action: true, entityType: true, createdAt: true, actorUser: { select: { email: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: MAX_REPORT_EXPORT_ROWS + 1,
  });
  return {
    header: ["Action", "Entity", "Actor", "Date"],
    rows: rows.map((r) => [r.action, r.entityType, r.actorUser?.email ?? "", iso(r.createdAt)]),
  };
}

/** The report as CSV, or null when it is over the row limit. */
export async function reportCsv(report: ReportExport, range: ReportRange): Promise<{ csv: string; count: number } | null> {
  const builders: Record<ReportExport, () => Promise<Csv>> = {
    payments: () => paymentsCsv(range),
    organizers: organizersCsv,
    exhibitors: exhibitorsCsv,
    visitors: visitorsCsv,
    subscriptions: subscriptionsCsv,
    activity: () => activityCsv(range),
  };
  const { header, rows } = await builders[report]();
  if (rows.length > MAX_REPORT_EXPORT_ROWS) return null;
  const lines = [header, ...rows].map((cells) => cells.map(escapeCsvCell).join(","));
  return { csv: "\uFEFF" + lines.join("\n"), count: rows.length };
}
