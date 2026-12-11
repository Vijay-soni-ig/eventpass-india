import type { Exhibition, Stall } from "@/types/exhibitor";

export { pageOf } from "./paging";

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
  stall: Pick<Stall, "id" | "code" | "buyerName" | "status" | "holdActive"> &
    Partial<Pick<Stall, "zone" | "stallType" | "heldForName" | "reservation">>,
  search: string,
  status: StallStatusFilter
): boolean {
  if (status === "held" && !isStallHeld(stall)) return false;
  if (status === "available" && (stall.status !== "available" || isStallHeld(stall))) return false;
  if ((status === "reserved" || status === "sold") && stall.status !== status) return false;
  const query = search.trim().toLowerCase();
  if (!query) return true;
  return [
    stall.code ?? stall.id,
    stall.buyerName ?? "",
    stall.zone ?? "",
    stall.stallType ?? "",
    stall.heldForName ?? "",
    stall.reservation?.forName ?? "",
  ].some((value) => value.toLowerCase().includes(query));
}

/** Who a reserved stall is waiting on: "For Nimbus Robotics · payment started" or "… · until 14:30". */
export function reservationNote(stall: Pick<Stall, "status" | "reservation">): string | null {
  if (stall.status !== "reserved" || !stall.reservation) return null;
  const who = stall.reservation.forName ? `For ${stall.reservation.forName}` : "Reserved by an exhibitor";
  if (stall.reservation.paymentStarted) return `${who} · payment started`;
  if (stall.reservation.expiresAt) {
    const time = new Date(stall.reservation.expiresAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    return `${who} · until ${time} unless they pay`;
  }
  return who;
}

const STATUS_WORD: Record<string, string> = { available: "Available", reserved: "Reserved", sold: "Sold" };

/** The rows of the export, with words for the status and the names behind holds and reservations. */
export function stallCsvRows(stalls: Stall[], exhibitionName: string) {
  return stalls.map((stall) => ({
    stall: stall.code ?? stall.id.slice(0, 6),
    exhibition: exhibitionName,
    type: formatStallType(stall.stallType),
    zone: stall.zone ?? "",
    size: stall.size ?? "",
    price: Number(stall.price),
    status: isStallHeld(stall) ? "Held" : (STATUS_WORD[stall.status] ?? stall.status),
    exhibitor: stall.buyerName ?? stall.reservation?.forName ?? (isStallHeld(stall) ? stall.heldForName ?? "" : ""),
  }));
}

export const STALL_CSV_COLUMNS = [
  { key: "stall", label: "Stall" },
  { key: "exhibition", label: "Exhibition" },
  { key: "type", label: "Type" },
  { key: "zone", label: "Zone" },
  { key: "size", label: "Size" },
  { key: "price", label: "Price" },
  { key: "status", label: "Status" },
  { key: "exhibitor", label: "Exhibitor" },
] as const;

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
