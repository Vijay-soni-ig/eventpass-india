/**
 * Real-world measurements for a floor plan. A plan is drawn in abstract canvas units; once the organizer says how
 * long one unit really is (metres per unit), stall areas, size labels and per-square-metre prices follow from it.
 * Mirrors server/src/lib/planScale.ts, which is what the apply-scale endpoint uses.
 */

export const MAX_METRES_PER_UNIT = 1000;

export const PRICE_ROUNDING_STEPS = [1, 10, 50, 100, 500, 1000] as const;
export type PriceRounding = (typeof PRICE_ROUNDING_STEPS)[number];

/** Metres per canvas unit from a real length measured along a stretch of the plan. */
export function metresPerUnitFromLength(realMetres: number, canvasUnits: number): number | null {
  if (!(realMetres > 0) || !(canvasUnits > 0) || !Number.isFinite(realMetres) || !Number.isFinite(canvasUnits)) return null;
  const scale = realMetres / canvasUnits;
  return scale > 0 && scale <= MAX_METRES_PER_UNIT ? scale : null;
}

/** Floor area in square metres of a stall drawn width x height canvas units. */
export function stallAreaSqm(widthUnits: number, heightUnits: number, metresPerUnit: number): number {
  return widthUnits * metresPerUnit * (heightUnits * metresPerUnit);
}

const halfMetre = (value: number) => {
  const half = Math.round(value * 2) / 2;
  return Number.isInteger(half) ? String(half) : half.toFixed(1);
};

/** "3 x 4.5 m": shorter side first, each to the nearest half metre. */
export function sizeLabelFromScale(widthUnits: number, heightUnits: number, metresPerUnit: number): string {
  const a = widthUnits * metresPerUnit;
  const b = heightUnits * metresPerUnit;
  return `${halfMetre(Math.min(a, b))} x ${halfMetre(Math.max(a, b))} m`;
}

export function priceFromArea(areaSqm: number, ratePerSqm: number, roundTo = 1): number {
  const step = roundTo > 0 ? roundTo : 1;
  return Math.max(0, Math.round((areaSqm * ratePerSqm) / step) * step);
}

/** "15 sq m", or "7.5 sq m" for small areas. */
export function formatArea(areaSqm: number): string {
  const rounded = areaSqm >= 100 ? Math.round(areaSqm) : Math.round(areaSqm * 10) / 10;
  return `${rounded.toLocaleString("en-IN")} sq m`;
}

/** The plan's scale as a number, or null when it is unset or unusable (the API returns decimals as strings). */
export function readScale(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 && n <= MAX_METRES_PER_UNIT ? n : null;
}
