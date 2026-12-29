import { describe, expect, it } from "vitest";
import { periodFromParams, periodWords, withoutReportLimits, withReportLimits } from "./reportPeriod";

describe("report period", () => {
  it("reads real days only", () => {
    expect(periodFromParams(new URLSearchParams("from=2026-11-01&to=2026-11-05"))).toEqual({ from: "2026-11-01", to: "2026-11-05" });
    expect(periodFromParams(new URLSearchParams("from=soon"))).toBeNull();
  });
  it("says the dates in words", () => {
    expect(periodWords({ from: "2026-11-01", to: "2026-11-05" })).toBe("1–5 Nov 2026");
    expect(periodWords({ from: "2026-11-05", to: "2026-11-05" })).toBe("5 Nov 2026");
    expect(periodWords({ from: "2026-11-01", to: null })).toBe("since 1 Nov 2026");
  });
  it("passes the limits on, and takes them off again", () => {
    const params = new URLSearchParams("event=event:1&from=2026-11-01&type=stall");
    expect(withReportLimits("?page=2", params, ["from", "to", "type"])).toBe("?page=2&from=2026-11-01&type=stall");
    expect(withoutReportLimits(params).toString()).toBe("event=event%3A1");
  });
});
