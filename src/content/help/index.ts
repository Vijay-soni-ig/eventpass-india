import type { GuideBlock } from "../guides/types";

/**
 * Help-centre how-to articles, shown on /help and at /help/:slug. Every article here is live: help
 * content is written from behaviour the product already has, so there is no draft state. The slugs
 * are mirrored in server/src/lib/publishedHelp.ts for the sitemap (a test checks they match).
 *
 * This file must stay free of "@/" imports: server tests import it directly.
 */
export interface HelpArticle {
  slug: string;
  title: string;
  description: string;
  /** Matches a topic on the help page. */
  audience: "organizers" | "exhibitors";
  updatedOn: string;
  blocks: GuideBlock[];
  related?: Array<{ label: string; to: string }>;
}

export const HELP_ARTICLES: HelpArticle[] = [
  {
    slug: "create-and-publish-an-event",
    title: "Create and publish your first event",
    description: "The steps from a new draft to a live event page that visitors can find and book.",
    audience: "organizers",
    updatedOn: "2026-12-21",
    blocks: [
      { type: "p", text: "You can build an event as a draft, check it, and publish it only when you are ready. Visitors cannot see a draft." },
      {
        type: "ol",
        items: [
          "Sign in to your organizer account and choose Create exhibition (or create an event from the Events list).",
          "Fill in the details: name, description, dates, venue and images.",
          "Set up ticket types and prices.",
          "If other businesses will exhibit, configure stalls and their pricing.",
          "Complete the checklist on your dashboard. It shows what is still missing before the event can go live.",
          "Publish. Your event goes live as soon as you publish it.",
        ],
      },
      { type: "callout", text: "Dates, ticket sales and attendees are separate for every event, so check the dates carefully before you publish." },
    ],
    related: [{ label: "How exhibiting works", to: "/how-exhibitions-work" }, { label: "Plans and pricing", to: "/pricing" }],
  },
  {
    slug: "approve-exhibitors-automatically",
    title: "Approve verified exhibitors automatically",
    description: "Let exhibitors with approved business verification pick a stall straight away, and keep reviewing everyone else.",
    audience: "organizers",
    updatedOn: "2026-12-21",
    blocks: [
      { type: "p", text: "By default you review every exhibitor application. If you trust exhibitors whose business verification (KYC) is already approved, you can skip that step for them." },
      {
        type: "ol",
        items: [
          "Open the exhibition and go to its Exhibitors tab, then Applications.",
          "Turn on \"Approve verified exhibitors automatically\".",
        ],
      },
      { type: "p", text: "Exhibitors with approved verification can then pick a stall straight away. Everyone else still waits for your review. The setting is off by default and you can turn it off again at any time." },
    ],
    related: [{ label: "How exhibiting works", to: "/how-exhibitions-work" }],
  },
  {
    slug: "reuse-an-event-you-ran-before",
    title: "Reuse an event you ran before",
    description: "Copy a past event into a new draft so you do not set up tickets and details again.",
    audience: "organizers",
    updatedOn: "2026-12-21",
    blocks: [
      { type: "p", text: "Duplicating an event gives you a new draft with the same details and ticket types." },
      {
        type: "ul",
        items: [
          "For an exhibition, open the ⋯ menu on the Exhibitions list and choose Duplicate.",
          "For any other event, use Copy on the Events list.",
        ],
      },
      { type: "p", text: "Dates, ticket sales and attendees are not copied. Choose new dates before you publish." },
    ],
  },
  {
    slug: "what-happens-when-you-cancel-an-event",
    title: "What happens when you cancel an event",
    description: "How refunds and notices work for buyers if you cancel a published event.",
    audience: "organizers",
    updatedOn: "2026-12-21",
    blocks: [
      { type: "p", text: "If you cancel an event, refunds for all paid orders start automatically and buyers do not need to ask. We tell them by email." },
      {
        type: "ul",
        items: [
          "Refunds go to the original payment method. Bank times vary: UPI is usually fastest, and cards can take up to 7 working days.",
          "Free tickets and tickets already checked in are not refunded.",
        ],
      },
      { type: "callout", text: "Cancel only when you are sure. If the event is only moving to new dates, tickets stay valid for the new date instead of being refunded." },
    ],
    related: [{ label: "Refund policy", to: "/refund-policy" }],
  },
  {
    slug: "book-a-stall-as-an-exhibitor",
    title: "Book a stall as an exhibitor",
    description: "What you need before you can reserve and pay for a stall, and the steps to do it.",
    audience: "exhibitors",
    updatedOn: "2026-12-21",
    blocks: [
      { type: "p", text: "You can apply to an exhibition as soon as your company profile is saved. Reserving a stall and paying need your business verification (KYC) to be approved first, so submit it early." },
      {
        type: "ol",
        items: [
          "Save your company profile.",
          "Submit your business verification (KYC) and wait for approval.",
          "Apply to the exhibition you want to join.",
          "After the organizer approves your application, open the exhibition and pick your stall.",
          "Pay to confirm the booking.",
        ],
      },
    ],
    related: [{ label: "For exhibitors", to: "/exhibitors" }],
  },
];

export const helpArticlePath = (slug: string): string => `/help/${slug}`;
export const findHelpArticle = (slug: string | undefined): HelpArticle | undefined =>
  slug ? HELP_ARTICLES.find((a) => a.slug === slug) : undefined;
