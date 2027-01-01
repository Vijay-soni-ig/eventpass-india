import { describe, expect, it } from "vitest";
import { askBarName, askBest, askNumber, askScope } from "./askEvent";

describe("Ask your event words", () => {
  it("writes numbers the Indian way", () => {
    expect(askNumber({ label: "received", value: 125000, unit: "money" })).toBe("₹1,25,000 received");
    expect(askNumber({ label: "of stalls sold", value: 40, unit: "percent" })).toBe("40% of stalls sold");
    expect([1, 2].map((value) => askNumber({ label: "stalls sold", value, unit: "count" }))).toEqual(["1 stall sold", "2 stalls sold"]);
  });
  it("says which event and dates a number covers", () => {
    const base = { kind: "answer" as const, datesLeftOut: false, main: { label: "", value: 0, unit: "count" as const }, others: [], chart: null, report: { label: "", path: "" } };
    expect(askScope({ ...base, event: null, period: null })).toBe("All your events · up to now");
    expect(askScope({ ...base, event: "Surat Expo", period: { from: "2026-11-01", to: "2026-11-05" } })).toBe("Surat Expo · 1–5 Nov 2026");
  });
  it("names bars and finds the best one", () => {
    expect(askBarName("links", "")).toBe("Direct or untagged");
    expect(askBarName("months", "2026-11")).toBe("Nov 2026");
    expect(askBest({ kind: "days", unit: "money", more: 0, rows: [{ label: "2026-11-01", value: 0 }, { label: "2026-11-02", value: 300 }] })).toBe("Most on 2 Nov: ₹300");
    expect(askBest({ kind: "days", unit: "count", more: 0, rows: [{ label: "2026-11-01", value: 0 }] })).toBeNull();
  });
});
