import type { Exhibition, Stall } from "@/types/exhibitor";

export const STALLS_PAGE_SIZE = 25;

export type StallStatusFilter = "all" | "available" | "held" | "reserved" | "sold";

/**
 * The exhibition the Stalls page opens on: the one a link asked for, otherwise
 * the next live one, then the next draft, then whatever is first.
 */
export function defaultStallsExhibitionId(
  exhibitions: Pick<Exhibition, "id" | "status" | "startDate">[],
  requestedId: string | null,
  now: Date = new Date()
): string | undefined {
  if (requestedId && exhibitions.some((e) => e.id === requestedId)) return requestedId;
  const byStart = (a: Pick<Exhibition, "startDate">, b: Pick<Exhibition, "startDate">) =>
    (a.startDate ? Date.parse(a.startDate) : Infinity) - (b.startDate ? Date.parse(b.startDate) : Infinity);
  const notOver = (e: Pick<Exhibition, "startDate">) => !e.startDate || Date.parse(e.startDate) >= now.getTime() - 86_400_000 * 30;
  for (const status of ["live", "draft"] as const) {
    const match = exhibitions.filter((e) => e.status === status && notOver(e)).sort(byStart)[0];
    if (match) return match.id;
  }
  return exhibitions[0]?.id;
}

export function isStallHeld(stall: Pick<Stall, "status" | "holdActive">): boolean {
  return stall.status === "available" && Boolean(stall.holdActive);
}

export function matchesStallFilters(
  stall: Pick<Stall, "id" | "code" | "buyerName" | "status" | "holdActive">,
  search: string,
  status: StallStatusFilter
): boolean {
  if (status === "held" && !isStallHeld(stall)) return false;
  if (status === "available" && (stall.status !== "available" || isStallHeld(stall))) return false;
  if ((status === "reserved" || status === "sold") && stall.status !== status) return false;
  const query = search.trim().toLowerCase();
  if (!query) return true;
  return [stall.code ?? stall.id, stall.buyerName ?? ""].some((value) => value.toLowerCase().includes(query));
}

/** "3x3", "3×3m" and "3 x 3 m" all read as "3×3 m"; anything else is shown as typed. */
export function formatStallSize(size: string | null | undefined): string {
  if (!size) return "—";
  const match = size.trim().match(/^(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*m?$/i);
  return match ? `${match[1]}×${match[2]} m` : size;
}

export function formatStallType(type: string | null | undefined): string {
  if (!type) return "—";
  return type.charAt(0).toUpperCase() + type.slice(1);
}

export function pageOf<T>(items: T[], page: number, pageSize = STALLS_PAGE_SIZE) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, page), totalPages);
  const start = (current - 1) * pageSize;
  return {
    page: current,
    totalPages,
    items: items.slice(start, start + pageSize),
    from: items.length === 0 ? 0 : start + 1,
    to: Math.min(start + pageSize, items.length),
  };
}
