import { describe, expect, it } from "vitest";
import { exhibitorNextStep, matchesExhibitorFilters, sortExhibitorRows, stallCodes } from "./exhibitorList";

const row = (status: Parameters<typeof exhibitorNextStep>[0]["status"], createdAt: string, name = "Acme", stalls: { code: string | null }[] = []) => ({
  status,
  createdAt,
  business: { companyName: name },
  stalls,
});

describe("matchesExhibitorFilters", () => {
  it("groups statuses into the page's stages", () => {
    expect(matchesExhibitorFilters(row("applied", "2026-01-01"), "", "review")).toBe(true);
    expect(matchesExhibitorFilters(row("stall_pending", "2026-01-01"), "", "approved")).toBe(true);
    expect(matchesExhibitorFilters(row("payment_pending", "2026-01-01"), "", "payment")).toBe(true);
    expect(matchesExhibitorFilters(row("stall_reserved", "2026-01-01"), "", "payment")).toBe(true);
    expect(matchesExhibitorFilters(row("cancelled", "2026-01-01"), "", "closed")).toBe(true);
    expect(matchesExhibitorFilters(row("confirmed", "2026-01-01"), "", "review")).toBe(false);
    expect(matchesExhibitorFilters(row("confirmed", "2026-01-01"), "", "all")).toBe(true);
  });

  it("searches the business name and stall codes", () => {
    const r = row("confirmed", "2026-01-01", "GreenLeaf Organics", [{ code: "A-03" }]);
    expect(matchesExhibitorFilters(r, "greenleaf", "all")).toBe(true);
    expect(matchesExhibitorFilters(r, "a-03", "all")).toBe(true);
    expect(matchesExhibitorFilters(r, "nimbus", "all")).toBe(false);
  });
});

describe("sortExhibitorRows", () => {
  it("puts applications to review first, oldest first, then the rest newest first", () => {
    const rows = [
      row("confirmed", "2026-01-02", "old confirmed"),
      row("applied", "2026-03-01", "new application"),
      row("approved", "2026-02-01", "recent approved"),
      row("applied", "2026-01-15", "old application"),
    ];
    expect(sortExhibitorRows(rows).map((r) => r.business.companyName)).toEqual([
      "old application",
      "new application",
      "recent approved",
      "old confirmed",
    ]);
  });
});

describe("exhibitorNextStep", () => {
  it("names what is waiting", () => {
    expect(exhibitorNextStep(row("applied", "x"))).toBe("review");
    expect(exhibitorNextStep(row("approved", "x"))).toBe("assign_stall");
    expect(exhibitorNextStep(row("approved", "x", "a", [{ code: "A-01" }]))).toBeNull();
    expect(exhibitorNextStep(row("payment_pending", "x"))).toBe("awaiting_payment");
    expect(exhibitorNextStep(row("confirmed", "x"))).toBeNull();
  });
});

describe("stallCodes", () => {
  it("lists every stall", () => {
    expect(stallCodes(row("confirmed", "x", "a", [{ code: "A-01" }, { code: "A-02" }]))).toBe("A-01, A-02");
    expect(stallCodes(row("confirmed", "x"))).toBe("—");
  });
});
