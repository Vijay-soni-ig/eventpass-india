import type { DrawnStallInput } from "@/hooks/organizer/useFloorPlanLayout";
import { MAX_CODE_LENGTH } from "./vectorImport/codes";

/** Type and price set for some stalls of an import, instead of the ones for all. */
export interface OwnValues {
  stallType?: DrawnStallInput["stallType"];
  price?: number;
}

/**
 * `count` codes counting up from the first one: "A-101" gives A-101, A-102, ... and "A09" gives A09, A10, ...
 * Null when the first code does not end in a number, or the codes would get too long.
 */
export function numberInOrder(first: string, count: number): string[] | null {
  const match = /^(.*?)(\d{1,9})$/.exec(first.trim());
  if (!match) return null;
  const [, prefix, digits] = match;
  const codes = Array.from({ length: count }, (_, i) => `${prefix}${String(Number(digits) + i).padStart(digits.length, "0")}`);
  return codes.every((code) => code.length <= MAX_CODE_LENGTH) ? codes : null;
}
