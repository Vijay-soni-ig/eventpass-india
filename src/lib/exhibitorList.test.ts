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

describe("applications to other kinds of events", () => {
  it("fall into the same stages and read as words", async () => {
    const { STAGE_OF_STATUS, STATUS_LABEL, countExhibitorStages } = await import("./exhibitorList");
    expect(STAGE_OF_STATUS.APPLIED).toBe("review");
    expect(STAGE_OF_STATUS.WITHDRAWN).toBe("closed");
    expect(STATUS_LABEL.stall_pending).toBe("Waiting for a stall");
    expect(STATUS_LABEL.WITHDRAWN).toBe("Withdrawn");
    expect(countExhibitorStages([{ status: "APPLIED" }, { status: "applied" }, { status: "CONFIRMED" }])).toEqual({
      all: 3, review: 2, approved: 0, payment: 0, confirmed: 1, closed: 0,
    });
  });

  it("need review first, and link to the event's own applications", async () => {
    const { exhibitorApplicationPath, exhibitorEventValue } = await import("./exhibitorList");
    expect(exhibitorNextStep({ status: "APPLIED", stalls: [] })).toBe("review");
    expect(exhibitorNextStep({ status: "CONFIRMED", stalls: [] })).toBeNull();
    expect(sortExhibitorRows([row("confirmed", "2026-03-01"), row("APPLIED", "2026-01-01")])[0].status).toBe("APPLIED");
    expect(exhibitorApplicationPath({ kind: "event", parentId: "e1" })).toBe("/organizer/events/e1/exhibitor-applications");
    expect(exhibitorApplicationPath({ kind: "exhibition", parentId: "x1" })).toBe("/organizer/exhibitions/x1/applications");
    expect(exhibitorEventValue({ kind: "event", parentId: "e1" })).toBe("event:e1");
  });

  it("export with readable status, type and reason", async () => {
    const { exhibitorCsvRows } = await import("./exhibitorList");
    const [line] = exhibitorCsvRows([{
      key: "event:p1", kind: "event", id: "p1", parentId: "e1", parentName: "DevConf", status: "REJECTED",
      createdAt: "2026-05-02T10:00:00Z", business: { id: "b1", companyName: "=Acme" }, stalls: [], applicationNote: null, reviewNote: "Full",
    }]);
    expect(line).toEqual({ business: "=Acme", event: "DevConf", type: "Event", status: "Rejected", stalls: "", appliedOn: "2026-05-02", reviewNote: "Full" });
  });
});
