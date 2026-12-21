import { describe, expect, it } from "vitest";
import { CASE_STUDIES, type CaseStudy } from "../content/caseStudies";
import { caseStudyProblems, findCaseStudy, publishedCaseStudies } from "./caseStudies";

const study = (over: Partial<CaseStudy> = {}): CaseStudy => ({
  slug: "x", status: "draft", organizerName: "O", eventName: "E", title: "T", summary: "S", challenge: "C", whatTheyDid: ["a"],
  results: [{ value: "1", label: "l", source: "Organizer-reported", period: "2026" }], ...over,
});

describe("case studies", () => {
  it("lists only published studies and finds by slug", () => {
    const list = [study({ slug: "a", status: "published" }), study({ slug: "b" })];
    expect(publishedCaseStudies(list).map((c) => c.slug)).toEqual(["a"]);
    expect(findCaseStudy("b", list)?.slug).toBe("b");
    expect(findCaseStudy("zzz", list)).toBeUndefined();
  });
  it("refuses to publish without approval, dates or sourced results", () => {
    expect(caseStudyProblems(study())).toEqual([]);
    expect(caseStudyProblems(study({ status: "published" }))).toEqual(["missing approvedOn", "missing publishedOn"]);
    expect(caseStudyProblems(study({ status: "published", approvedOn: "2026-01-01", publishedOn: "2026-01-02", results: [] }))).toEqual(["no results"]);
  });
  it("every study in the repo is publishable when marked published", () => {
    for (const c of CASE_STUDIES) expect(caseStudyProblems(c), c.slug).toEqual([]);
  });
});
