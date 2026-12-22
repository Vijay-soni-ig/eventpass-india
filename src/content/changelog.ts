/**
 * What's new on ExhibitTix, newest first. Only list changes that are live and that an organizer or
 * exhibitor would notice. Write each item in plain words and never claim something that is not
 * switched on in production. This file must stay free of "@/" imports: server tests import it.
 */
export interface ChangelogEntry {
  /** ISO date (YYYY-MM-DD) the change went live. */
  date: string;
  title: string;
  items: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    date: "2026-12-22",
    title: "Organizer guides",
    items: [
      "Three new guides: running a trade show in India, pricing and selling stalls, and selling event tickets online.",
      "You can sign up on the Guides page to get new guides by email, and unsubscribe at any time.",
    ],
  },
  {
    date: "2026-12-21",
    title: "Guides and step-by-step help",
    items: [
      "The Help centre now has step-by-step articles for creating and publishing an event, approving verified exhibitors automatically, reusing an event, cancelling an event and booking a stall.",
      "Help search covers these articles as well as the questions and answers.",
    ],
  },
  {
    date: "2026-12-20",
    title: "A simpler organizer workspace",
    items: [
      "A shorter organizer menu, with one Attendees item and one Promote item and tabs inside each.",
      "A lighter dashboard that shows your numbers as charts.",
      "The first-event checklist now includes a payments step.",
    ],
  },
  {
    date: "2026-12-16",
    title: "Floor plan updates",
    items: [
      "After you import a floor plan, a review summary shows what was found before you publish.",
      "Exhibitor names show on the map.",
      "Stalls can carry a list of facilities and a note for exhibitors.",
    ],
  },
  {
    date: "2026-12-15",
    title: "Better tickets for visitors",
    items: [
      "A redesigned ticket screen with a PDF ticket to download.",
      "A confirmation email with the PDF tickets attached when tickets are issued.",
    ],
  },
  {
    date: "2026-12-04",
    title: "Organizer referrals",
    items: ["An organizer you refer gets you a ₹5,000 credit on their first paid plan."],
  },
  {
    date: "2026-12-03",
    title: "Cancelling an event refunds buyers automatically",
    items: [
      "If you cancel a published event, refunds for paid orders start automatically and buyers are told by email.",
      "The cancel dialog shows the refund total, and the event page shows refund progress.",
    ],
  },
];
