import type { Stall } from "@/types/exhibitor";
import type { BulkStallSkip } from "@/hooks/exhibitor/useExhibitions";

export interface ZoneSummary {
  zone: string;
  stallIds: string[];
  min: number;
  max: number;
}

/** Groups stalls by zone label (case-insensitive, first spelling wins), with the price span of each; stalls without a zone are left out. */
export function summarizeZones(stalls: Array<Pick<Stall, "id" | "zone" | "price">>): ZoneSummary[] {
  const zones = new Map<string, ZoneSummary>();
  for (const stall of stalls) {
    const label = (stall.zone ?? "").trim();
    if (!label) continue;
    const key = label.toLowerCase();
    const price = Number(stall.price);
    const existing = zones.get(key);
    if (existing) {
      existing.stallIds.push(stall.id);
      if (Number.isFinite(price)) {
        existing.min = Math.min(existing.min, price);
        existing.max = Math.max(existing.max, price);
      }
    } else {
      zones.set(key, { zone: label, stallIds: [stall.id], min: Number.isFinite(price) ? price : 0, max: Number.isFinite(price) ? price : 0 });
    }
  }
  return Array.from(zones.values()).sort((a, b) => a.zone.localeCompare(b.zone));
}

/** Turns the server's skip list into one short, readable sentence. */
export function describeSkipped(skipped: BulkStallSkip[]): string {
  if (skipped.length === 0) return "";
  const codes = skipped.slice(0, 5).map((s) => s.code ?? "unknown");
  const more = skipped.length > 5 ? ` and ${skipped.length - 5} more` : "";
  return `${skipped.length} left unchanged (${codes.join(", ")}${more}): ${skipped[0].reason}`;
}
