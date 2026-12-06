import { describe, expect, it } from "vitest";
import { approximatePrice, isDisplayCurrency } from "./displayCurrency";

describe("approximatePrice", () => {
  it("converts rupees at the indicative rate with an approximate marker", () => {
    expect(approximatePrice(930, "USD")).toBe("≈ $10.00");
    expect(approximatePrice(93, "USD")).toBe("≈ $1.00");
    expect(approximatePrice(25_300, "AED")).toMatch(/^≈ .*1,000$/);
  });
  it("uses whole units for large amounts and cents for small ones", () => {
    expect(approximatePrice(15_000, "USD")).toBe("≈ $161");
  });
  it("shows nothing for INR, free or invalid amounts", () => {
    expect(approximatePrice(1500, "INR")).toBeNull();
    expect(approximatePrice(0, "USD")).toBeNull();
    expect(approximatePrice(-5, "USD")).toBeNull();
    expect(approximatePrice(Number.NaN, "USD")).toBeNull();
  });
});

describe("approximatePrice with live rates", () => {
  it("prefers a live rate over the built-in one and ignores unusable values", () => {
    expect(approximatePrice(1000, "USD", { USD: 100 })).toBe("≈ $10.00");
    expect(approximatePrice(930, "USD", { USD: 0 })).toBe("≈ $10.00");
    expect(approximatePrice(930, "USD", { EUR: 50 })).toBe("≈ $10.00");
  });
});

describe("isDisplayCurrency", () => {
  it("accepts only supported codes (including no prototype keys)", () => {
    expect(isDisplayCurrency("EUR")).toBe(true);
    expect(isDisplayCurrency("XYZ")).toBe(false);
    expect(isDisplayCurrency("toString")).toBe(false);
    expect(isDisplayCurrency(null)).toBe(false);
  });
});
