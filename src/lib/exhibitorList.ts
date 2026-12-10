import type { ParticipationStatus } from "@/hooks/exhibitor/useParticipations";

export type ExhibitorStage = "all" | "review" | "approved" | "payment" | "confirmed" | "closed";

/** Which tile a participation status falls under on the organizer's Exhibitors page. */
export const STAGE_OF_STATUS: Record<ParticipationStatus, Exclude<ExhibitorStage, "all">> = {
  applied: "review",
  approved: "approved",
  stall_pending: "approved",
  stall_reserved: "payment",
  payment_pending: "payment",
  confirmed: "confirmed",
  rejected: "closed",
  cancelled: "closed",
};

interface RowLike {
  status: ParticipationStatus;
  createdAt: string;
  business?: { companyName: string | null } | null;
  stalls: { code: string | null }[];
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
    const aReview = a.status === "applied";
    const bReview = b.status === "applied";
    if (aReview !== bReview) return aReview ? -1 : 1;
    const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    return aReview ? diff : -diff;
  });
}

export type ExhibitorNextStep = "review" | "assign_stall" | "awaiting_payment" | null;

/** What the organizer (or the exhibitor) has to do next for this participation. */
export function exhibitorNextStep(row: Pick<RowLike, "status" | "stalls">): ExhibitorNextStep {
  if (row.status === "applied") return "review";
  if ((row.status === "approved" || row.status === "stall_pending") && row.stalls.length === 0) return "assign_stall";
  if (row.status === "stall_reserved" || row.status === "payment_pending") return "awaiting_payment";
  return null;
}

export function stallCodes(row: Pick<RowLike, "stalls">): string {
  return row.stalls.map((s) => s.code ?? "—").join(", ") || "—";
}
