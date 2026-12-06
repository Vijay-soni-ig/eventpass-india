import { describe, expect, it } from "vitest";
import { approximatePrice, isDisplayCurrency } from "./displayCurrency";

describe("approximatePrice", () => {
  it("converts rupees at the indicative rate with an approximate marker", () => {
    expect(approximatePrice(880, "USD")).toBe("≈ $10.00");
    expect(approximatePrice(88, "USD")).toBe("≈ $1.00");
    expect(approximatePrice(24_000, "AED")).toMatch(/^≈ .*1,000$/);
  });
  it("uses whole units for large amounts and cents for small ones", () => {
    expect(approximatePrice(15_000, "USD")).toBe("≈ $170");
  });
  it("shows nothing for INR, free or invalid amounts", () => {
    expect(approximatePrice(1500, "INR")).toBeNull();
    expect(approximatePrice(0, "USD")).toBeNull();
    expect(approximatePrice(-5, "USD")).toBeNull();
    expect(approximatePrice(Number.NaN, "USD")).toBeNull();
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
