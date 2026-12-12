import { sortByStallCode } from "@/lib/stallCodes";
import type { ParticipationStatus } from "@/hooks/exhibitor/useParticipations";

export type ExhibitorStage = "all" | "review" | "approved" | "payment" | "confirmed" | "closed";

/** Statuses of an application to a non-exhibition event (a conference with an expo area, say). */
export type EventApplicationStatus = "APPLIED" | "CONFIRMED" | "REJECTED" | "WITHDRAWN";
export type ExhibitorRowStatus = ParticipationStatus | EventApplicationStatus;

/** Which tile a participation status falls under on the organizer's Exhibitors page. */
export const STAGE_OF_STATUS: Record<ExhibitorRowStatus, Exclude<ExhibitorStage, "all">> = {
  applied: "review",
  approved: "approved",
  stall_pending: "approved",
  stall_reserved: "payment",
  payment_pending: "payment",
  confirmed: "confirmed",
  rejected: "closed",
  cancelled: "closed",
  APPLIED: "review",
  CONFIRMED: "confirmed",
  REJECTED: "closed",
  WITHDRAWN: "closed",
};

/** Words an organizer reads, instead of the stored codes. */
export const STATUS_LABEL: Record<ExhibitorRowStatus, string> = {
  applied: "Needs review",
  approved: "Approved",
  stall_pending: "Waiting for a stall",
  stall_reserved: "Stall reserved",
  payment_pending: "Awaiting payment",
  confirmed: "Confirmed",
  rejected: "Rejected",
  cancelled: "Cancelled",
  APPLIED: "Needs review",
  CONFIRMED: "Confirmed",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
};

/** The StatusBadge colour for each status. */
export const STATUS_TONE: Record<ExhibitorRowStatus, string> = {
  applied: "applied",
  approved: "approved",
  stall_pending: "stall_pending",
  stall_reserved: "stall_reserved",
  payment_pending: "payment_pending",
  confirmed: "confirmed",
  rejected: "rejected",
  cancelled: "cancelled",
  APPLIED: "applied",
  CONFIRMED: "confirmed",
  REJECTED: "rejected",
  WITHDRAWN: "cancelled",
};

export type ExhibitorRowKind = "exhibition" | "event";

/** One application on the Exhibitors page, to an exhibition or to another kind of event. */
export interface ExhibitorListRow {
  key: string;
  kind: ExhibitorRowKind;
  id: string;
  /** The exhibition's or the event's id. */
  parentId: string;
  parentName: string;
  status: ExhibitorRowStatus;
  createdAt: string;
  business?: { id: string; companyName: string | null } | null;
  stalls: { id?: string; code: string | null }[];
  applicationNote: string | null;
  reviewNote: string | null;
}

interface RowLike {
  status: ExhibitorRowStatus;
  createdAt: string;
  business?: { companyName: string | null } | null;
  stalls: { code: string | null }[];
}

/** The `?event=` value for a row: `exhibition:<id>` or `event:<id>`, the same as on Visitors and Tickets. */
export const exhibitorEventValue = (row: Pick<ExhibitorListRow, "kind" | "parentId">) => `${row.kind}:${row.parentId}`;

/** Where the organizer reviews this application in full. */
export function exhibitorApplicationPath(row: Pick<ExhibitorListRow, "kind" | "parentId">): string {
  return row.kind === "exhibition"
    ? `/organizer/exhibitions/${row.parentId}/applications`
    : `/organizer/events/${row.parentId}/exhibitor-applications`;
}

export function matchesExhibitorFilters(row: RowLike, search: string, stage: ExhibitorStage): boolean {
  if (stage !== "all" && STAGE_OF_STATUS[row.status] !== stage) return false;
  const query = search.trim().toLowerCase();
  if (!query) return true;
  return [row.business?.companyName ?? "", ...row.stalls.map((s) => s.code ?? "")].some((value) => value.toLowerCase().includes(query));
}

/** Applications waiting for review come first, oldest first; everything else newest first. */
export function sortExhibitorRows<T extends RowLike>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const aReview = STAGE_OF_STATUS[a.status] === "review";
    const bReview = STAGE_OF_STATUS[b.status] === "review";
    if (aReview !== bReview) return aReview ? -1 : 1;
    const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    return aReview ? diff : -diff;
  });
}

export function countExhibitorStages(rows: Pick<RowLike, "status">[]): Record<ExhibitorStage, number> {
  const result: Record<ExhibitorStage, number> = { all: rows.length, review: 0, approved: 0, payment: 0, confirmed: 0, closed: 0 };
  for (const row of rows) result[STAGE_OF_STATUS[row.status]] += 1;
  return result;
}

export type ExhibitorNextStep = "review" | "assign_stall" | "awaiting_payment" | null;

/** What the organizer (or the exhibitor) has to do next for this participation. */
export function exhibitorNextStep(row: Pick<RowLike, "status" | "stalls">): ExhibitorNextStep {
  if (row.status === "applied" || row.status === "APPLIED") return "review";
  if ((row.status === "approved" || row.status === "stall_pending") && row.stalls.length === 0) return "assign_stall";
  if (row.status === "stall_reserved" || row.status === "payment_pending") return "awaiting_payment";
  return null;
}

/** Stall codes, or a dash. Events without a floor plan have no stalls. */
export function stallCodes(row: Pick<RowLike, "stalls">): string {
  return sortByStallCode(row.stalls).map((s) => s.code ?? "—").join(", ") || "—";
}

/** The rows of the export, in the order the page shows them. */
export function exhibitorCsvRows(rows: ExhibitorListRow[]) {
  return rows.map((row) => ({
    business: row.business?.companyName ?? "",
    event: row.parentName,
    type: row.kind === "exhibition" ? "Exhibition" : "Event",
    status: STATUS_LABEL[row.status],
    stalls: row.stalls.map((s) => s.code ?? "").filter(Boolean).join(" "),
    appliedOn: row.createdAt.slice(0, 10),
    reviewNote: row.reviewNote ?? "",
  }));
}

export const EXHIBITOR_CSV_COLUMNS = [
  { key: "business", label: "Business" },
  { key: "event", label: "Exhibition or event" },
  { key: "type", label: "Type" },
  { key: "status", label: "Status" },
  { key: "stalls", label: "Stalls" },
  { key: "appliedOn", label: "Applied on" },
  { key: "reviewNote", label: "Review note" },
] as const;

/** The status tiles on the Exhibitors page and an exhibition's Applications tab. */
export const STAGE_TILES: { value: ExhibitorStage; label: string; tone: string }[] = [
  { value: "all", label: "All", tone: "text-foreground" },
  { value: "review", label: "Needs review", tone: "text-warning-ink" },
  { value: "approved", label: "Approved", tone: "text-primary" },
  { value: "payment", label: "Awaiting payment", tone: "text-warning-ink" },
  { value: "confirmed", label: "Confirmed", tone: "text-success-ink" },
  { value: "closed", label: "Rejected or cancelled", tone: "text-muted-foreground" },
];
