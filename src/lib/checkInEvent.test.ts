import { describe, expect, it } from "vitest";
import { defaultCheckInEventId, scanResultTone } from "./checkInEvent";

const events = [
  { id: "past", startDate: "2026-11-01", endDate: "2026-11-02" },
  { id: "running", startDate: "2026-12-10", endDate: "2026-12-12" },
  { id: "soon", startDate: "2026-12-20", endDate: null },
  { id: "later", startDate: "2027-01-15", endDate: null },
  { id: "undated", startDate: null, endDate: null },
];

describe("defaultCheckInEventId", () => {
  it("prefers the link, then this device's last event", () => {
    expect(defaultCheckInEventId(events, { requested: "later", remembered: "soon", today: "2026-12-11" })).toBe("later");
    expect(defaultCheckInEventId(events, { requested: "gone", remembered: "soon", today: "2026-12-11" })).toBe("soon");
  });

  it("otherwise opens on the event running today, then the next one", () => {
    expect(defaultCheckInEventId(events, { today: "2026-12-11T09:00:00Z" })).toBe("running");
    expect(defaultCheckInEventId(events, { today: "2026-12-13" })).toBe("soon");
  });

  it("falls back to the latest event once everything is over", () => {
    expect(defaultCheckInEventId(events, { today: "2027-03-01" })).toBe("later");
    expect(defaultCheckInEventId([{ id: "only", startDate: null }], { today: "2027-03-01" })).toBe("only");
    expect(defaultCheckInEventId([], { today: "2027-03-01" })).toBe("");
  });
});

describe("scanResultTone", () => {
  it("is green, amber or red", () => {
    expect(scanResultTone("success")).toContain("success");
    expect(scanResultTone("duplicate")).toContain("warning");
    expect(scanResultTone("rejected")).toContain("destructive");
  });
});
