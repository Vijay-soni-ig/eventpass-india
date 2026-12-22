import { describe, expect, it } from "vitest";
import { formatMoney } from "./money";

describe("formatMoney", () => {
  it("shows whole rupees without decimals and uses Indian grouping", () => {
    expect(formatMoney(499)).toBe("₹499");
    expect(formatMoney(1250000)).toBe("₹12,50,000");
    expect(formatMoney("5000")).toBe("₹5,000");
  });
  it("shows two decimals when there are paise", () => {
    expect(formatMoney(499.5)).toBe("₹499.50");
  });
  it("shows two decimals on receipts", () => {
    expect(formatMoney(5000, { fixed: true })).toBe("₹5,000.00");
  });
  it("shows other currencies by code", () => {
    expect(formatMoney(12, { currency: "usd" })).toBe("USD 12");
  });
  it("treats missing or invalid values as zero", () => {
    expect(formatMoney(null)).toBe("₹0");
    expect(formatMoney(Number.NaN)).toBe("₹0");
  });
});
