import { describe, expect, it } from "vitest";
import { weekendRange } from "@/lib/weekend";

describe("weekendRange", () => {
  it("is the coming Saturday and Sunday on a weekday", () => {
    expect(weekendRange(new Date(2026, 11, 9))).toEqual({ dateFrom: "2026-12-12", dateTo: "2026-12-13" }); // Wednesday
  });
  it("starts today on a Saturday", () => {
    expect(weekendRange(new Date(2026, 11, 12))).toEqual({ dateFrom: "2026-12-12", dateTo: "2026-12-13" });
  });
  it("is only today on a Sunday", () => {
    expect(weekendRange(new Date(2026, 11, 13))).toEqual({ dateFrom: "2026-12-13", dateTo: "2026-12-13" });
  });
  it("crosses a month and year end", () => {
    expect(weekendRange(new Date(2026, 11, 30))).toEqual({ dateFrom: "2027-01-02", dateTo: "2027-01-03" });
  });
});
