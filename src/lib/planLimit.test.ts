import { afterEach, describe, expect, it, vi } from "vitest";
import { announcePlanLimit } from "@/lib/planLimit";

describe("announcePlanLimit", () => {
  const dispatchEvent = vi.fn();
  afterEach(() => vi.unstubAllGlobals());
  const announce = (details: Record<string, unknown>) => {
    dispatchEvent.mockReset();
    vi.stubGlobal("window", { dispatchEvent });
    announcePlanLimit(details, "Full");
    return dispatchEvent.mock.calls[0]?.[0]?.detail;
  };

  it("passes on what the organizer was doing", () => {
    expect(announce({ organizerId: "o", resource: "stall", needed: 62, plan: "Basic" })).toEqual({ organizerId: "o", resource: "stall", needed: 62, message: "Full" });
  });

  it("stays silent for visitors and exhibitors, whose errors carry no organizer", () => {
    expect(announce({ resource: "visitor" })).toBeUndefined();
    expect(announce({ organizerId: "o", resource: "something_else" })).toBeUndefined();
  });
});
