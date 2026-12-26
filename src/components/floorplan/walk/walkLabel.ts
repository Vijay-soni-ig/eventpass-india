import { WALK_METRES_PER_MINUTE } from "./stallInsights";

/** Metres as people say them: to the nearest 5, or 10 from 100 on. */
export function walkMetres(metres: number): number {
  return metres < 100 ? Math.max(5, Math.round(metres / 5) * 5) : Math.round(metres / 10) * 10;
}

/** For "More passing visitors than 98% of stalls": never 100, which would count the stall itself. */
export const busierThan = (percentile: number) => Math.min(99, percentile);

/** "35 m · about 1 min". */
export function walkLabel(metres: number): string {
  return `${walkMetres(metres)} m · about ${Math.max(1, Math.round(metres / WALK_METRES_PER_MINUTE))} min`;
}
