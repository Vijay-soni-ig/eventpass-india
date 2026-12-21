/**
 * A guide is a long-form article for organizers, kept as typed data (no CMS, no markdown parser).
 * Content lives in src/content/guides/*.ts so every change goes through review and CI.
 *
 * `draft` guides are written for review: they render at their own URL with a "draft" notice and
 * noindex, but are never listed, linked from the footer or put in the sitemap. Flip `status` to
 * "published" (and add the slug to server/src/lib/publishedGuides.ts, a test checks they match)
 * once a person has reviewed the text.
 *
 * This file must stay free of "@/" imports: server tests import it directly.
 */
export type GuideBlock =
  | { type: "h2"; text: string }
  | { type: "h3"; text: string }
  | { type: "p"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] }
  | { type: "callout"; text: string };

export type GuideStatus = "draft" | "published";

export interface GuideLink {
  label: string;
  to: string;
}

export interface Guide {
  slug: string;
  title: string;
  /** One or two sentences: the search result snippet and the card text. */
  description: string;
  category: string;
  status: GuideStatus;
  /** ISO date (YYYY-MM-DD) the guide went live. Required once published. */
  publishedOn?: string;
  /** ISO date of the last substantive edit. */
  updatedOn: string;
  blocks: GuideBlock[];
  faqs?: Array<{ question: string; answer: string }>;
  /** Product pages to send the reader to next. */
  related?: GuideLink[];
}
