import { CASE_STUDIES, type CaseStudy } from "../content/caseStudies";

export const publishedCaseStudies = (list: CaseStudy[] = CASE_STUDIES): CaseStudy[] =>
  list.filter((c) => c.status === "published");

export const findCaseStudy = (slug: string | undefined, list: CaseStudy[] = CASE_STUDIES): CaseStudy | undefined =>
  slug ? list.find((c) => c.slug === slug) : undefined;

export const caseStudyPath = (slug: string): string => `/case-studies/${slug}`;

/** A study may only be published with the organizer's approval date, a publish date and a source on every result. */
export function caseStudyProblems(study: CaseStudy): string[] {
  if (study.status !== "published") return [];
  const problems: string[] = [];
  if (!study.approvedOn) problems.push("missing approvedOn");
  if (!study.publishedOn) problems.push("missing publishedOn");
  if (study.results.length === 0) problems.push("no results");
  for (const r of study.results) if (!r.source || !r.period) problems.push(`result "${r.label}" lacks a source or period`);
  return problems;
}
