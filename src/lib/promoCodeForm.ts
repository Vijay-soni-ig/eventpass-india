export interface OrganizerPromoCode {
  id: string;
  eventId: string;
  code: string;
  discountType: "PERCENT" | "FIXED";
  /** Decimal string from the API. */
  discountValue: string;
  maxRedemptions: number | null;
  startsAt: string | null;
  expiresAt: string | null;
  active: boolean;
  /** Visitor tickets, stall bookings, or both. */
  appliesTo: PromoAppliesTo;
  redemptions: number;
}

export type PromoAppliesTo = "TICKETS" | "STALLS" | "ALL";

export const APPLIES_TO_LABEL: Record<PromoAppliesTo, string> = {
  TICKETS: "Visitor tickets",
  STALLS: "Stall bookings",
  ALL: "Tickets and stalls",
};

export function describeDiscount(promo: Pick<OrganizerPromoCode, "discountType" | "discountValue">): string {
  const value = Number(promo.discountValue);
  return promo.discountType === "PERCENT" ? `${value}% off` : `₹${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })} off`;
}

/** The one label that says whether visitors can use the code right now. */
export function promoState(promo: OrganizerPromoCode, now = new Date()): { label: string; usable: boolean } {
  if (!promo.active) return { label: "Switched off", usable: false };
  if (promo.startsAt && new Date(promo.startsAt) > now) return { label: "Not started", usable: false };
  if (promo.expiresAt && new Date(promo.expiresAt) <= now) return { label: "Expired", usable: false };
  if (promo.maxRedemptions !== null && promo.redemptions >= promo.maxRedemptions) return { label: "Fully used", usable: false };
  return { label: "Active", usable: true };
}

export function describeUses(promo: Pick<OrganizerPromoCode, "redemptions" | "maxRedemptions">): string {
  return promo.maxRedemptions === null ? `${promo.redemptions} used` : `${promo.redemptions} of ${promo.maxRedemptions} used`;
}

export interface PromoFormInput { code: string; discountType: "PERCENT" | "FIXED"; value: string; limit: string; expires: string; appliesTo: PromoAppliesTo }

/** Turns the form into the API payload, or the first thing the organizer must fix. */
export function buildPromoPayload(input: PromoFormInput): { ok: true; payload: Record<string, unknown> } | { ok: false; message: string } {
  const code = input.code.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) return { ok: false, message: "Use 3 to 32 letters, numbers, dashes or underscores for the code" };
  const value = Number(input.value);
  if (!input.value.trim() || !Number.isFinite(value) || value <= 0) return { ok: false, message: "Enter the discount" };
  if (input.discountType === "PERCENT" && (value < 1 || value > 100)) return { ok: false, message: "A percentage discount must be between 1 and 100" };
  let maxRedemptions: number | null = null;
  if (input.limit.trim()) {
    maxRedemptions = Number(input.limit);
    if (!Number.isInteger(maxRedemptions) || maxRedemptions < 1) return { ok: false, message: "The limit must be a whole number of uses, or empty for no limit" };
  }
  let expiresAt: string | null = null;
  if (input.expires) {
    // The code stops working at the end of the chosen day, India time.
    const end = new Date(`${input.expires}T23:59:59+05:30`);
    if (Number.isNaN(end.getTime())) return { ok: false, message: "Choose a valid expiry date" };
    expiresAt = end.toISOString();
  }
  return { ok: true, payload: { code, discountType: input.discountType, discountValue: value, maxRedemptions, expiresAt, appliesTo: input.appliesTo } };
}
