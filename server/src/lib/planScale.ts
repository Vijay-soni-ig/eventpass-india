/**
 * Real-world measurements for a floor plan. A plan is drawn in abstract canvas units; once the organizer says how
 * long one unit really is (metres per unit), stall areas, size labels and per-square-metre prices follow from it.
 */

/** Longest edge of any realistic hall, in metres; a larger scale is a typo. */
export const MAX_METRES_PER_UNIT = 1000;

export const PRICE_ROUNDING_STEPS = [1, 10, 50, 100, 500, 1000] as const;

/** Metres per canvas unit from a real length measured along a stretch of the plan. */
export function metresPerUnitFromLength(realMetres: number, canvasUnits: number): number | null {
  if (!(realMetres > 0) || !(canvasUnits > 0) || !Number.isFinite(realMetres) || !Number.isFinite(canvasUnits)) return null;
  const scale = realMetres / canvasUnits;
  return scale > 0 && scale <= MAX_METRES_PER_UNIT ? scale : null;
}

/** Floor area in square metres of a stall drawn width x height canvas units (rotation does not change area). */
export function stallAreaSqm(widthUnits: number, heightUnits: number, metresPerUnit: number): number {
  return widthUnits * metresPerUnit * (heightUnits * metresPerUnit);
}

/** Nearest half metre, the precision stalls are sold at. */
function halfMetre(value: number): string {
  const half = Math.round(value * 2) / 2;
  return Number.isInteger(half) ? String(half) : half.toFixed(1);
}

/** "3 x 4.5 m": shorter side first, each rounded to the nearest half metre. */
export function sizeLabelFromScale(widthUnits: number, heightUnits: number, metresPerUnit: number): string {
  const a = widthUnits * metresPerUnit;
  const b = heightUnits * metresPerUnit;
  return `${halfMetre(Math.min(a, b))} x ${halfMetre(Math.max(a, b))} m`;
}

/** Price for an area at a rate per square metre, rounded to the nearest `roundTo` rupees (never negative). */
export function priceFromArea(areaSqm: number, ratePerSqm: number, roundTo = 1): number {
  const step = roundTo > 0 ? roundTo : 1;
  return Math.max(0, Math.round((areaSqm * ratePerSqm) / step) * step);
}
