import { describe, expect, it } from "vitest";
import { promoErrorMessage, promoQuoteKey } from "./promoQuote";

describe("promoQuoteKey", () => {
  it("ignores line order but not quantity or payment method", () => {
    const a = [{ eventTicketTypeId: "a", quantity: 1 }, { eventTicketTypeId: "b", quantity: 2 }];
    const reversed = [...a].reverse();
    expect(promoQuoteKey(a, "gateway")).toBe(promoQuoteKey(reversed, "gateway"));
    expect(promoQuoteKey(a, "gateway")).not.toBe(promoQuoteKey(a, "direct"));
    expect(promoQuoteKey(a, "gateway")).not.toBe(promoQuoteKey([{ eventTicketTypeId: "a", quantity: 2 }, a[1]], "gateway"));
  });
});

describe("promoErrorMessage", () => {
  it("uses the server message and has a fallback", () => {
    expect(promoErrorMessage(new Error("This promo code has expired"))).toBe("This promo code has expired");
    expect(promoErrorMessage("nope")).toBe("This promo code could not be applied");
  });
});
