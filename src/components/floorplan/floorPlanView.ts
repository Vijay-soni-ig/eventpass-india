import type { CSSProperties } from "react";
import type { PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { STALL_FEATURES, type StallFeature } from "@/lib/stallFeatures";
import { formatArea, readScale, stallAreaSqm } from "@/lib/planScale";

// How a read-only floor plan is coloured and filtered. Shared by the public map
// and the exhibitor stall picker so both read the same way.

export type ColorMode = "status" | "price" | "type" | "zone";
export type TypeFilter = "all" | "premium" | "standard" | "basic" | "corner" | "island";

export interface MapView {
  mode: ColorMode;
  availableOnly: boolean;
  type: TypeFilter;
  /** Text typed in the stall search box; matches stall codes. */
  query: string;
  /** Only stalls at or below this price; null = no limit. */
  maxPrice: number | null;
  /** A size label as organizers wrote it, or "all". */
  size: string;
  /** Facility tags a stall must have (all of them); empty = no requirement. */
  features: string[];
}

export const ALL_SIZES = "all";

export const DEFAULT_VIEW: MapView = { mode: "status", availableOnly: false, type: "all", query: "", maxPrice: null, size: ALL_SIZES, features: [] };

/** The same colours with every filter cleared, so that any stall shows. */
export const showEverything = (view: MapView): MapView => ({ ...DEFAULT_VIEW, mode: view.mode });

/** True when any filter (not the colour mode) narrows the map. */
export function isFiltered(view: MapView): boolean {
  return view.availableOnly || view.type !== "all" || view.query.trim() !== "" || view.maxPrice !== null || view.size !== ALL_SIZES || view.features.length > 0;
}

export const sizeKey = (size: string | null | undefined) => (size ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** Distinct size labels in use, in first-seen order (blank sizes are skipped). */
export function distinctSizes(stalls: PublicStallSummary[]): string[] {
  const seen = new Map<string, string>();
  for (const stall of stalls) {
    const key = sizeKey(stall.size);
    if (key && !seen.has(key)) seen.set(key, (stall.size ?? "").trim());
  }
  return Array.from(seen.values());
}

/** The stall whose code is exactly `query` (ignoring case and spaces); used to jump to it. */
export function findStallByCode<T extends { code: string | null }>(stalls: T[], query: string): T | null {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return null;
  return stalls.find((s) => (s.code ?? "").trim().toLowerCase() === wanted) ?? null;
}

/** What Enter in the search box jumps to: the stall with exactly that code, else the only stall whose exhibitor name contains the text. */
export function findStallByQuery<T extends { code: string | null; exhibitor?: { name: string } | null }>(stalls: T[], query: string): T | null {
  const byCode = findStallByCode(stalls, query);
  if (byCode) return byCode;
  const wanted = query.trim().toLowerCase();
  if (wanted.length < 2) return null;
  const named = stalls.filter((s) => (s.exhibitor?.name ?? "").toLowerCase().includes(wanted));
  return named.length === 1 ? named[0] : null;
}

/** "15 sq m" for a stall on a calibrated plan, or null when the plan has no scale or the stall is not on it. */
export function areaLabelFor(
  plan: { scaleMetresPerUnit?: number | string | null; objects: Array<{ stallId: string; width: string | number; height: string | number }> },
  stallId: string
): string | null {
  const scale = readScale(plan.scaleMetresPerUnit);
  if (!scale) return null;
  const object = plan.objects.find((o) => o.stallId === stallId);
  if (!object) return null;
  const area = stallAreaSqm(Number(object.width), Number(object.height), scale);
  return Number.isFinite(area) && area > 0 ? formatArea(area) : null;
}

/** What a stall is, in one line: "Premium stall · 3m x 3m · about 9 sq m". */
export function stallSummary(stall: Pick<PublicStallSummary, "stallType" | "size">, area?: string | null): string {
  const type = stall.stallType ? `${stall.stallType.charAt(0).toUpperCase()}${stall.stallType.slice(1)} stall` : "Stall";
  return [type, stall.size?.trim(), area && `about ${area}`].filter(Boolean).join(" · ");
}

/** At most this many stalls can be compared side by side. */
export const MAX_COMPARE = 3;

/** Adds or removes a stall from the comparison; a full comparison ignores further additions. */
export function toggleCompare(ids: string[], id: string): string[] {
  if (ids.includes(id)) return ids.filter((x) => x !== id);
  return ids.length >= MAX_COMPARE ? ids : [...ids, id];
}

export const PRICE_BANDS = 5;
// Fill strength per price band, lowest to highest.
export const BAND_ALPHA = [0.12, 0.28, 0.44, 0.6, 0.76];

export interface PriceRange {
  min: number;
  max: number;
}

export function formatPrice(price: string | number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(Number(price));
}

/** Price span of the stalls that can still be booked; null when none can. */
export function priceRange(stalls: PublicStallSummary[]): PriceRange | null {
  const prices = stalls.filter((s) => s.status === "available").map((s) => Number(s.price)).filter(Number.isFinite);
  if (prices.length === 0) return null;
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

/** 0 (cheapest) to PRICE_BANDS - 1 (dearest); everything is band 0 when all prices are equal. */
export function priceBand(price: number, range: PriceRange): number {
  if (range.max <= range.min) return 0;
  const ratio = (price - range.min) / (range.max - range.min);
  return Math.min(PRICE_BANDS - 1, Math.max(0, Math.floor(ratio * PRICE_BANDS)));
}

export function stallMatchesFilters(stall: PublicStallSummary, view: MapView, disabledIds?: Set<string>): boolean {
  if (view.availableOnly && (stall.status !== "available" || disabledIds?.has(stall.id))) return false;
  if (view.type !== "all" && stall.stallType !== view.type) return false;
  const query = view.query.trim().toLowerCase();
  if (query && !(stall.code ?? "").toLowerCase().includes(query) && !(stall.exhibitor?.name ?? "").toLowerCase().includes(query)) return false;
  if (view.maxPrice !== null && Number(stall.price) > view.maxPrice) return false;
  if (view.size !== ALL_SIZES && sizeKey(stall.size) !== sizeKey(view.size)) return false;
  if (view.features.length > 0 && !view.features.every((f) => stall.features?.includes(f))) return false;
  return true;
}

export interface PriceVisual {
  className: string;
  style?: CSSProperties;
}

/** Theme colours used for categories, in order. Each is a CSS variable holding "H S% L%". */
const CATEGORY_TOKENS = ["--primary", "--info", "--success", "--warning", "--destructive", "--muted-foreground"] as const;

const TYPE_TOKEN: Record<string, (typeof CATEGORY_TOKENS)[number]> = {
  premium: "--warning",
  standard: "--info",
  basic: "--muted-foreground",
  corner: "--success",
  island: "--primary",
};

export interface CategoryColour {
  /** Stroke / swatch colour. */
  solid: string;
  /** Fill colour. */
  fill: string;
}

function colourOf(token: string, alpha: number): CategoryColour {
  return { solid: `hsl(var(${token}))`, fill: `hsl(var(${token}) / ${alpha})` };
}

/** Distinct zone labels in use, case-insensitive, sorted; the order fixes each zone's colour. */
export function distinctZones(stalls: PublicStallSummary[]): string[] {
  const seen = new Map<string, string>();
  for (const stall of stalls) {
    const label = (stall.zone ?? "").trim();
    if (label && !seen.has(label.toLowerCase())) seen.set(label.toLowerCase(), label);
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

/** Colour for a stall type; unknown or unset types read as "basic". */
export function typeColour(stallType: string | null | undefined): CategoryColour {
  return colourOf(TYPE_TOKEN[stallType ?? ""] ?? "--muted-foreground", 0.35);
}

/** Colour for a zone: the theme colours in turn, lighter on the second lap so neighbours stay distinguishable. */
export function zoneColour(zone: string | null | undefined, zones: string[]): CategoryColour | null {
  const label = (zone ?? "").trim().toLowerCase();
  if (!label) return null;
  const index = zones.findIndex((z) => z.toLowerCase() === label);
  if (index < 0) return null;
  return colourOf(CATEGORY_TOKENS[index % CATEGORY_TOKENS.length], index >= CATEGORY_TOKENS.length ? 0.2 : 0.38);
}

/** What the legend shows for the type and zone colourings. */
export function categoryLegend(mode: "type" | "zone", stalls: PublicStallSummary[]): Array<{ label: string; colour: CategoryColour }> {
  if (mode === "type") {
    const order = ["premium", "standard", "basic", "corner", "island"];
    return order.filter((t) => stalls.some((s) => s.stallType === t)).map((t) => ({ label: t.charAt(0).toUpperCase() + t.slice(1), colour: typeColour(t) }));
  }
  const zones = distinctZones(stalls);
  const legend = zones.map((z) => ({ label: z, colour: zoneColour(z, zones) as CategoryColour }));
  if (stalls.some((s) => !(s.zone ?? "").trim())) legend.push({ label: "No zone", colour: colourOf("--muted-foreground", 0.15) });
  return legend;
}

/**
 * Appearance of a stall under the current colouring, or null for the plain status colours.
 * Stalls that can no longer be booked turn grey in every colouring, like the price view.
 */
export function stallVisual(stall: PublicStallSummary, view: MapView, range: PriceRange | null, zones: string[]): PriceVisual | null {
  if (view.mode === "price") return priceVisual(stall, range);
  if (view.mode !== "type" && view.mode !== "zone") return null;
  if (stall.status !== "available") return { className: "bg-muted border-border opacity-60" };
  const colour = view.mode === "type" ? typeColour(stall.stallType) : zoneColour(stall.zone, zones) ?? colourOf("--muted-foreground", 0.15);
  return { className: "hover:brightness-95", style: { backgroundColor: colour.fill, borderColor: colour.solid } };
}

/**
 * The same colouring as `stallVisual` / the status palette, as a theme token and a strength, for views that are not
 * drawn with CSS classes (the 3D hall). `muted` marks stalls the 2D map greys out.
 */
export interface StallTone {
  token: string;
  alpha: number;
  muted: boolean;
}

const STATUS_TOKEN: Record<string, string> = { available: "--success", reserved: "--warning", sold: "--destructive" };
// Stalls that can no longer be booked: the muted surface, like "bg-muted opacity-60" on the 2D map.
export const UNBOOKABLE_TONE: StallTone = { token: "--muted", alpha: 1, muted: true };

/** The visitor's map: who is where, like VISITOR_STALL_CLASSES (occupied "bg-primary/10", empty a plain card). */
export function visitorTone(stall: PublicStallSummary): StallTone {
  return stall.exhibitor ? { token: "--primary", alpha: 0.1, muted: false } : UNBOOKABLE_TONE;
}

export function stallTone(stall: PublicStallSummary, view: MapView, range: PriceRange | null, zones: string[]): StallTone {
  if (view.mode === "status") return { token: STATUS_TOKEN[stall.status] ?? "--muted-foreground", alpha: 0.2, muted: stall.status === "sold" };
  if (stall.status !== "available") return UNBOOKABLE_TONE;
  if (view.mode === "price") return range ? { token: "--primary", alpha: BAND_ALPHA[priceBand(Number(stall.price), range)], muted: false } : UNBOOKABLE_TONE;
  if (view.mode === "type") return { token: TYPE_TOKEN[stall.stallType ?? ""] ?? "--muted-foreground", alpha: 0.35, muted: false };
  const label = (stall.zone ?? "").trim().toLowerCase();
  const index = label ? zones.findIndex((z) => z.toLowerCase() === label) : -1;
  if (index < 0) return { token: "--muted-foreground", alpha: 0.15, muted: false };
  return { token: CATEGORY_TOKENS[index % CATEGORY_TOKENS.length], alpha: index >= CATEGORY_TOKENS.length ? 0.2 : 0.38, muted: false };
}

/** Appearance of one stall when the map is coloured by price. */
export function priceVisual(stall: PublicStallSummary, range: PriceRange | null): PriceVisual {
  if (stall.status !== "available" || !range) return { className: "bg-muted border-border opacity-60" };
  const band = priceBand(Number(stall.price), range);
  return {
    className: "hover:brightness-95",
    style: { backgroundColor: `hsl(var(--primary) / ${BAND_ALPHA[band]})`, borderColor: "hsl(var(--primary))" },
  };
}

export function bookedPercent(stalls: PublicStallSummary[]): number {
  if (stalls.length === 0) return 0;
  return Math.round((stalls.filter((s) => s.status !== "available").length / stalls.length) * 100);
}

/** A stall box needs this much room (canvas units) before the exhibitor's name is printed on it as well as its code. */
const NAME_MIN_WIDTH = 64;
const NAME_MIN_HEIGHT = 40;

/** True when the company name fits on the stall box itself; smaller boxes show it in the tooltip and details only. */
export function canShowNameOnStall(width: number, height: number, name: string | null | undefined): boolean {
  return Boolean(name && name.trim()) && width >= NAME_MIN_WIDTH && height >= NAME_MIN_HEIGHT;
}

/** Facility tags that at least one stall on the plan has, in the standard order, so the filter only offers real choices. */
export function featuresInUse(stalls: PublicStallSummary[]): StallFeature[] {
  return STALL_FEATURES.filter((f) => stalls.some((s) => s.features?.includes(f)));
}

/** Adds the tag to the required list, or removes it when already there. */
export function toggleFeature(features: string[], feature: string): string[] {
  return features.includes(feature) ? features.filter((f) => f !== feature) : [...features, feature];
}
