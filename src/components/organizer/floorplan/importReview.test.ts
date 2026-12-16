import { describe, expect, it } from "vitest";
import { stallsToCheck, summarizeReview, type ReviewRow } from "./importReview";

const rows: ReviewRow[] = [
  { id: "a", include: true, labelled: true, hasIssue: false },
  { id: "b", include: true, labelled: false, hasIssue: false },
  { id: "c", include: true, labelled: true, hasIssue: true },
  { id: "d", include: false, labelled: true, hasIssue: true },
  { id: "e", include: false, labelled: false, hasIssue: false },
];

describe("import review", () => {
  it("counts each stall once", () => {
    expect(summarizeReview(rows)).toEqual({ ready: 1, problems: 1, autoNamed: 1, unticked: 2 });
  });
  it("lists only ticked stalls that need a look", () => {
    expect([...stallsToCheck(rows)].sort()).toEqual(["b", "c"]);
  });
  it("handles an empty list", () => {
    expect(summarizeReview([])).toEqual({ ready: 0, problems: 0, autoNamed: 0, unticked: 0 });
  });
});
