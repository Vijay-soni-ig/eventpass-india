import { Prisma } from "@prisma/client";
import type { VisitorScope } from "./organizerVisitors";
import { escapeCsvCell, formatIstDateTime } from "./csv";
import { indiaDay, periodCondition, type ReportGroup, type ReportPeriod } from "./reportPeriod";

/**
 * The organizer's Payments list, filtered, counted, totalled and paged in the database. Two kinds of payment:
 * Event checkout orders (every event type, and the Event behind each exhibition) and stall bookings. Before this
 * the page downloaded every payment the organizer ever took and paged it in the browser.
 */

export const PAYMENT_PAGE_SIZE = 25;
export const MAX_PAYMENT_EXPORT_ROWS = 10000;
export const PAYMENT_VIEWS = ["all", "paid", "refunded", "not_completed"] as const;
export type PaymentView = (typeof PAYMENT_VIEWS)[number];

export const PAYMENT_TYPES = ["order", "stall"] as const;
export type PaymentType = (typeof PAYMENT_TYPES)[number];

export type PaymentFilters = { organizerIds: string[]; scope: VisitorScope; search?: string; view: PaymentView; period?: ReportPeriod | null; type?: PaymentType };

export type OrganizerPaymentRow = {
  key: string;
  type: "order" | "stall";
  paymentId: string | null;
  who: string;
  eventKey: string;
  eventName: string;
  what: string;
  amount: number;
  refundedAmount: number;
  status: string;
  createdAt: Date;
  reference: string;
  /** Orders are refunded whole (or one ticket at a time from Visitors); bookings can be refunded in part. */
  allowPartialRefund: boolean;
  /** False once a ticket was used at the gate: the server refuses that refund. */
  canRefund: boolean;
};

type Queryable = Pick<Prisma.TransactionClient, "$queryRaw">;

const escapeLike = (value: string) => value.replace(/[\\%_]/g, (char) => `\\${char}`);

function paymentsSource(organizerIds: string[]) {
  const organizers = Prisma.join(organizerIds);
  return Prisma.sql`
    SELECT 'order-' || o.id AS key, 'order'::text AS type, p.id AS "paymentId",
           COALESCE(NULLIF(first_r."attendeeName", ''), first_r."attendeeEmail", '—') AS who,
           CASE WHEN ex.id IS NOT NULL THEN 'exhibition:' || ex.id ELSE 'event:' || e.id END AS "eventKey",
           COALESCE(ex.name, e.title) AS "eventName",
           COALESCE(lines.label, o.quantity || ' tickets') || CASE p.provider WHEN 'organizer_direct' THEN ' · paid to your UPI' WHEN 'organizer_counter' THEN ' · paid at your counter' ELSE '' END AS what,
           COALESCE(p.amount, o."totalAmount")::numeric AS amount,
           COALESCE(p."refundedAmount", 0)::numeric AS "refundedAmount",
           CASE WHEN p.status::text = 'paid' AND o.status::text = 'FAILED' THEN 'refund_due' ELSE COALESCE(p.status::text, lower(o.status::text)) END AS status,
           o."createdAt" AS "createdAt",
           -- A free order's payment carries an internal free_<id> marker, not a provider reference: show the order's short number.
           CASE WHEN left(p."providerPaymentId", 5) = 'free_' OR p.provider = 'organizer_counter' THEN upper(left(o.id, 8))
                ELSE COALESCE(p."providerPaymentId", p."providerOrderId", upper(left(COALESCE(p.id, o.id), 8))) END AS reference,
           FALSE AS "allowPartialRefund",
           NOT EXISTS (SELECT 1 FROM event_tickets t WHERE t.event_ticket_order_id = o.id AND t.status = 'USED') AS "canRefund"
      FROM event_ticket_orders o
      JOIN events e ON e.id = o."eventId"
      LEFT JOIN exhibitions ex ON ex."eventId" = e.id
      LEFT JOIN payments p ON p.id = o."paymentId"
      LEFT JOIN LATERAL (
        SELECT r."attendeeName", r."attendeeEmail" FROM event_ticket_reservations r WHERE r."orderId" = o.id ORDER BY r.id LIMIT 1
      ) first_r ON TRUE
      LEFT JOIN LATERAL (
        SELECT string_agg(tt.name || ' × ' || r.quantity, ', ' ORDER BY r.id) AS label
          FROM event_ticket_reservations r JOIN event_ticket_types tt ON tt.id = r."eventTicketTypeId"
         WHERE r."orderId" = o.id AND r.quantity > 0
      ) lines ON TRUE
     WHERE e."organizerId" IN (${organizers})
    UNION ALL
    SELECT 'stall-' || sb.id, 'stall', p.id,
           COALESCE(biz."companyName", '—'),
           'exhibition:' || x.id, x.name, CASE WHEN s.code IS NOT NULL THEN 'Stall ' || s.code ELSE 'Stall' END,
           COALESCE(p.amount, sb."amountPaid")::numeric, COALESCE(p."refundedAmount", 0)::numeric,
           COALESCE(p.status::text, sb."paymentStatus"::text), sb."createdAt",
           COALESCE(p."providerPaymentId", p."providerOrderId", upper(left(COALESCE(p.id, sb.id), 8))),
           TRUE, TRUE
      FROM stall_bookings sb
      JOIN exhibitions x ON x.id = sb."exhibitionId"
      LEFT JOIN stalls s ON s.id = sb."stallId"
      LEFT JOIN exhibition_exhibitors ee ON ee.id = sb."exhibitionExhibitorId"
      LEFT JOIN exhibitor_businesses biz ON biz.id = ee."exhibitorBusinessId"
      LEFT JOIN payments p ON p.id = sb."paymentId"
     WHERE x."organizerId" IN (${organizers})
  `;
}

function scopeCondition(scope: VisitorScope) {
  if (!scope) return Prisma.sql`TRUE`;
  return Prisma.sql`v."eventKey" = ${`${scope.kind}:${scope.id}`}`;
}

function searchCondition(search: string | undefined) {
  const term = search?.trim();
  if (!term) return Prisma.sql`TRUE`;
  const pattern = `%${escapeLike(term)}%`;
  return Prisma.sql`(v.who ILIKE ${pattern} OR v."eventName" ILIKE ${pattern} OR v.what ILIKE ${pattern} OR v.reference ILIKE ${pattern})`;
}

function viewCondition(view: PaymentView) {
  if (view === "paid") return Prisma.sql`v.status = 'paid'`;
  if (view === "refunded") return Prisma.sql`v.status IN ('refunded', 'partially_refunded')`;
  if (view === "not_completed") return Prisma.sql`v.status NOT IN ('paid', 'refunded', 'partially_refunded')`;
  return Prisma.sql`TRUE`;
}

function scoped(filters: PaymentFilters, withSearchAndView: boolean) {
  return Prisma.sql`
    SELECT v.* FROM (${paymentsSource(filters.organizerIds)}) v
     WHERE ${scopeCondition(filters.scope)}
       AND ${periodCondition(Prisma.sql`v."createdAt"`, filters.period)}
       AND ${filters.type ? Prisma.sql`v.type = ${filters.type}` : Prisma.sql`TRUE`}
       AND ${withSearchAndView ? searchCondition(filters.search) : Prisma.sql`TRUE`}
       AND ${withSearchAndView ? viewCondition(filters.view) : Prisma.sql`TRUE`}
  `;
}

/**
 * Tile counts and money for the chosen event, dates and kind (search and the selected tile don't change them). Money is over
 * payments that went through: received, refunded, and what is left.
 */
export async function paymentSummary(db: Queryable, filters: PaymentFilters) {
  const rows = await db.$queryRaw<Array<{ all: bigint; paid: bigint; refunded: bigint; not_completed: bigint; received: Prisma.Decimal | null; refunded_amount: Prisma.Decimal | null }>>(Prisma.sql`
    SELECT count(*) AS all,
           count(*) FILTER (WHERE f.status = 'paid') AS paid,
           count(*) FILTER (WHERE f.status IN ('refunded', 'partially_refunded')) AS refunded,
           count(*) FILTER (WHERE f.status NOT IN ('paid', 'refunded', 'partially_refunded')) AS not_completed,
           sum(f.amount) FILTER (WHERE f.status IN ('paid', 'refunded', 'partially_refunded')) AS received,
           sum(f."refundedAmount") FILTER (WHERE f.status IN ('paid', 'refunded', 'partially_refunded')) AS refunded_amount
      FROM (${scoped(filters, false)}) f
  `);
  const row = rows[0];
  const round = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;
  const received = round(row?.received);
  const refunded = round(row?.refunded_amount);
  return {
    counts: { all: Number(row?.all ?? 0), paid: Number(row?.paid ?? 0), refunded: Number(row?.refunded ?? 0), not_completed: Number(row?.not_completed ?? 0) } as Record<PaymentView, number>,
    totals: { received, refunded, net: round(received - refunded) },
  };
}

/** Money by day, event or kind, over the same payments as the totals above. */
export async function groupPayments(db: Queryable, filters: PaymentFilters, by: "day" | "event" | "type"): Promise<Array<ReportGroup & { refunded: number }>> {
  const [key, label] = {
    day: [indiaDay(Prisma.sql`f."createdAt"`), indiaDay(Prisma.sql`f."createdAt"`)],
    event: [Prisma.sql`f."eventKey"`, Prisma.sql`f."eventName"`],
    type: [Prisma.sql`f.type`, Prisma.sql`f.type`],
  }[by];
  const rows = await db.$queryRaw<Array<{ key: string; label: string; received: Prisma.Decimal; refunded: Prisma.Decimal }>>(Prisma.sql`
    SELECT ${key} AS key, ${label} AS label, sum(f.amount) AS received, sum(f."refundedAmount") AS refunded
      FROM (${scoped(filters, false)}) f WHERE f.status IN ('paid', 'refunded', 'partially_refunded') GROUP BY 1, 2
  `);
  return rows.map((row) => ({ key: row.key, label: row.label, value: Number(row.received), refunded: Number(row.refunded) }));
}

export async function countPayments(db: Queryable, filters: PaymentFilters): Promise<number> {
  const rows = await db.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`SELECT count(*) AS count FROM (${scoped(filters, true)}) f`);
  return Number(rows[0]?.count ?? 0);
}

export async function listPayments(db: Queryable, filters: PaymentFilters, options: { skip: number; take: number }): Promise<OrganizerPaymentRow[]> {
  const rows = await db.$queryRaw<Array<Omit<OrganizerPaymentRow, "amount" | "refundedAmount"> & { amount: Prisma.Decimal; refundedAmount: Prisma.Decimal }>>(Prisma.sql`
    ${scoped(filters, true)}
    ORDER BY "createdAt" DESC, key DESC
    OFFSET ${options.skip} LIMIT ${options.take}
  `);
  return rows.map((row) => ({ ...row, amount: Number(row.amount), refundedAmount: Number(row.refundedAmount) }));
}

const TYPE_LABEL: Record<OrganizerPaymentRow["type"], string> = { order: "Ticket order", stall: "Stall" };
const STATUS_LABEL: Record<string, string> = {
  paid: "Paid",
  refund_due: "Refund due",
  partially_refunded: "Part refunded",
  refunded: "Refunded",
  created: "Not paid",
  pending: "Waiting for payment",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** The filtered list as an Excel-friendly CSV (BOM, formula-safe cells), newest first. */
export async function buildPaymentsCsv(db: Queryable, filters: PaymentFilters) {
  const rows = await listPayments(db, filters, { skip: 0, take: MAX_PAYMENT_EXPORT_ROWS });
  const header = ["Date (IST)", "Type", "Who", "Event", "What", "Amount", "Refunded", "Status", "Reference"];
  const lines = rows.map((row) =>
    [
      formatIstDateTime(row.createdAt),
      TYPE_LABEL[row.type],
      row.who,
      row.eventName,
      row.what,
      row.amount.toFixed(2),
      row.refundedAmount.toFixed(2),
      STATUS_LABEL[row.status] ?? row.status.replace(/_/g, " "),
      row.reference,
    ].map(escapeCsvCell).join(","),
  );
  return { csv: String.fromCharCode(0xfeff) + [header.map(escapeCsvCell).join(","), ...lines].join("\n"), count: rows.length };
}
