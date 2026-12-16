/**
 * Business rules for organizer-side stall management.
 *
 * A Stall is commercial inventory: bookings, payments and published floor
 * plans all point at it. StallBooking and FloorPlanObject both reference Stall
 * with onDelete: Cascade, so a careless delete would silently erase financial
 * booking records and change a public floor plan. These rules are kept pure
 * (no Prisma import) so they can be unit-tested and reused by the routes.
 */

export type StallStatusValue = "available" | "reserved" | "sold";

export interface StallFacts {
  status: StallStatusValue;
  /** Number of StallBooking rows of any payment status pointing at the stall. */
  bookingCount: number;
  /** True when the stall is currently assigned to an exhibitor participation. */
  hasExhibitor: boolean;
}

/** Fields that describe what is being sold. Locked once a stall is in play. */
export const COMMERCIAL_STALL_FIELDS = ["code", "stallType", "size", "price"] as const;

/** Trim a user-supplied stall code; blank becomes undefined (= no code). */
export function normalizeStallCode(code: string | undefined | null): string | undefined {
  const trimmed = (code ?? "").trim();
  return trimmed === "" ? undefined : trimmed;
}

/** Why a stall cannot be deleted, or null when deletion is safe. */
export function stallDeleteBlock(facts: StallFacts & { inPublishedFloorPlan: boolean }): string | null {
  if (facts.bookingCount > 0) {
    return "This stall has booking records and cannot be deleted. Booking history must be preserved.";
  }
  if (facts.status !== "available" || facts.hasExhibitor) {
    return "Only an available stall with no exhibitor assigned can be deleted.";
  }
  if (facts.inPublishedFloorPlan) {
    return "This stall is placed on a published floor plan. Remove it from the floor plan and republish before deleting it.";
  }
  return null;
}

/**
 * Why the given patch cannot be applied, or null when it is allowed.
 * Position/size geometry (posX, posY, width, height) is floor-plan layout and
 * is always editable; commercial fields are locked once the stall is not a
 * free, never-booked stall.
 */
export function stallEditBlock(facts: StallFacts, patchKeys: string[]): string | null {
  const touchesCommercial = patchKeys.some((k) => (COMMERCIAL_STALL_FIELDS as readonly string[]).includes(k));
  if (!touchesCommercial) return null;
  if (facts.bookingCount > 0 || facts.status !== "available" || facts.hasExhibitor) {
    return "Code, type, size and price can only be changed on an available stall that has never been booked.";
  }
  return null;
}

/** Most stalls one bulk request may touch. */
export const MAX_BULK_STALLS = 500;

/** Largest price change (percent) one bulk request may apply. */
export const MIN_PRICE_ADJUST_PERCENT = -90;
export const MAX_PRICE_ADJUST_PERCENT = 500;

/** A price moved by a percentage, rounded to paise and never below zero. */
export function adjustedPrice(price: number, percent: number): number {
  return Math.max(0, Math.round(price * (1 + percent / 100) * 100) / 100);
}

/** Facility tags an organizer can put on a stall; exhibitors see them before choosing. Keep in step with src/lib/stallFeatures.ts. */
export const STALL_FEATURES = ["two_sides_open", "near_entrance", "power", "water", "internet"] as const;
export type StallFeature = (typeof STALL_FEATURES)[number];

/** Notes are free text: trimmed, inner spaces collapsed, blank means "no note". */
export function normalizeStallNote(note: string | null | undefined): string | null {
  const cleaned = (note ?? "").trim().replace(/\s+/g, " ");
  return cleaned === "" ? null : cleaned;
}

/** Feature lists keep the order of STALL_FEATURES and drop repeats. */
export function normalizeStallFeatures(features: readonly string[] | undefined | null): StallFeature[] {
  const wanted = new Set(features ?? []);
  return STALL_FEATURES.filter((f) => wanted.has(f));
}

/** Zone labels are free text: trimmed, inner spaces collapsed, blank means "no zone". */
export function normalizeZone(zone: string | null | undefined): string | null {
  const cleaned = (zone ?? "").trim().replace(/\s+/g, " ");
  return cleaned === "" ? null : cleaned;
}

/** Case-insensitive duplicate check for a stall code within one exhibition. */
export function isDuplicateStallCode(existingCodes: Array<string | null>, candidate: string): boolean {
  const wanted = candidate.trim().toLowerCase();
  return existingCodes.some((c) => c !== null && c.trim().toLowerCase() === wanted);
}

/**
 * Gives every stall without a code the next free "S-01", "S-02" ... code, skipping codes that are
 * already taken (case-insensitive). Stalls that already carry a code are left untouched. Without a
 * code the organizer, exhibitor and visitor screens fall back to the first characters of the
 * database ID, which no one can read out or find on a floor plan.
 */
export function assignDefaultStallCodes<T extends { code?: string | null }>(
  stalls: T[],
  existingCodes: Array<string | null> = [],
): Array<T & { code: string }> {
  const taken = new Set<string>();
  for (const code of [...existingCodes, ...stalls.map((s) => s.code ?? null)]) {
    const normalized = normalizeStallCode(code);
    if (normalized) taken.add(normalized.toLowerCase());
  }
  let next = 1;
  return stalls.map((stall) => {
    const own = normalizeStallCode(stall.code);
    if (own) return { ...stall, code: own };
    let candidate: string;
    do {
      candidate = `S-${String(next++).padStart(2, "0")}`;
    } while (taken.has(candidate.toLowerCase()));
    taken.add(candidate.toLowerCase());
    return { ...stall, code: candidate };
  });
}
