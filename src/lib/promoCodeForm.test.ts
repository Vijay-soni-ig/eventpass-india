import { describe, expect, it } from "vitest";
import { buildPromoPayload, describeDiscount, describeUses, promoState, type OrganizerPromoCode } from "./promoCodeForm";

const promo = (over: Partial<OrganizerPromoCode> = {}): OrganizerPromoCode => ({
  id: "1", eventId: "e", code: "SAVE", discountType: "PERCENT", discountValue: "20.00", maxRedemptions: null,
  startsAt: null, expiresAt: null, active: true, appliesTo: "TICKETS", redemptions: 0, ...over,
});

describe("promo code labels", () => {
  it("describes the discount and uses", () => {
    expect(describeDiscount(promo())).toBe("20% off");
    expect(describeDiscount(promo({ discountType: "FIXED", discountValue: "1500.00" }))).toBe("₹1,500 off");
    expect(describeUses(promo({ redemptions: 3 }))).toBe("3 used");
    expect(describeUses(promo({ redemptions: 3, maxRedemptions: 10 }))).toBe("3 of 10 used");
  });
  it("says whether visitors can use it now", () => {
    const now = new Date("2026-12-10T00:00:00Z");
    expect(promoState(promo(), now)).toEqual({ label: "Active", usable: true });
    expect(promoState(promo({ active: false }), now).label).toBe("Switched off");
    expect(promoState(promo({ startsAt: "2026-12-11T00:00:00Z" }), now).label).toBe("Not started");
    expect(promoState(promo({ expiresAt: "2026-12-09T00:00:00Z" }), now).label).toBe("Expired");
    expect(promoState(promo({ maxRedemptions: 2, redemptions: 2 }), now).label).toBe("Fully used");
  });
});

describe("buildPromoPayload", () => {
  const base = { code: " spring 20 ", discountType: "PERCENT" as const, value: "20", limit: "", expires: "", appliesTo: "TICKETS" as const };
  it("normalises the code and builds the payload", () => {
    const result = buildPromoPayload(base);
    expect(result).toEqual({ ok: true, payload: { code: "SPRING20", discountType: "PERCENT", discountValue: 20, maxRedemptions: null, expiresAt: null, appliesTo: "TICKETS" } });
  });
  it("sends what the code is for", () => {
    const result = buildPromoPayload({ ...base, appliesTo: "STALLS" });
    expect(result.ok && result.payload.appliesTo).toBe("STALLS");
  });
  it("ends the code at the close of the chosen day in India", () => {
    const result = buildPromoPayload({ ...base, expires: "2026-12-31" });
    expect(result.ok && result.payload.expiresAt).toBe("2026-12-31T18:29:59.000Z");
  });
  it("rejects bad input with a reason", () => {
    expect(buildPromoPayload({ ...base, code: "a!" }).ok).toBe(false);
    expect(buildPromoPayload({ ...base, value: "" }).ok).toBe(false);
    expect(buildPromoPayload({ ...base, value: "150" }).ok).toBe(false);
    expect(buildPromoPayload({ ...base, discountType: "FIXED", value: "150" }).ok).toBe(true);
    expect(buildPromoPayload({ ...base, limit: "0" }).ok).toBe(false);
    expect(buildPromoPayload({ ...base, limit: "2.5" }).ok).toBe(false);
  });
});
