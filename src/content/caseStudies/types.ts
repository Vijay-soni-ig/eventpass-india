/**
 * A customer story. Real customers only, with their written approval (see docs/marketing/CASE_STUDY_TEMPLATE.md).
 * While `status` is "draft" a study opens by its URL with noindex, and is not listed or put in the sitemap.
 * This file must stay free of "@/" imports: server tests import it directly.
 */
export interface CaseStudyResult {
  /** The number as the organizer will read it, with its unit, for example "1,200 visitors". */
  value: string;
  label: string;
  /** Where the number comes from. */
  source: "Organizer-reported" | "ExhibitTix records";
  /** What period or event it covers. */
  period: string;
}

export interface CaseStudy {
  slug: string;
  status: "draft" | "published";
  organizerName: string;
  eventName: string;
  title: string;
  summary: string;
  challenge: string;
  whatTheyDid: string[];
  results: CaseStudyResult[];
  quote?: { text: string; speaker: string; role: string };
  /** ISO date the organizer approved the final text. Required before publishing. */
  approvedOn?: string;
  publishedOn?: string;
}
