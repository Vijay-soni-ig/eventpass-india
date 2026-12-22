import type { Guide } from "./types";

export const sellExhibitionStalls: Guide = {
  slug: "how-to-price-and-sell-exhibition-stalls",
  title: "How to price and sell exhibition stalls",
  description:
    "How to set stall prices, lay out the floor plan, and take bookings without double-booking or chasing payments by phone.",
  category: "Exhibitors",
  status: "published",
  publishedOn: "2026-12-22",
  updatedOn: "2026-12-22",
  blocks: [
    {
      type: "p",
      text: "Stall sales are a main source of money for many exhibition organizers, and there is a lot that can go wrong: two exhibitors promised the same stall, a verbal \"yes\" that never turns into payment, or a price list that changes by who asks. This guide covers how to set it up so it does not.",
    },
    { type: "h2", text: "Start with the floor plan, not the price list" },
    {
      type: "p",
      text: "Price follows position. Draw the hall first, mark entrances, pillars, exits and food areas, then group stalls into zones. Prices are easier to explain when they match what the exhibitor can see on the plan.",
    },
    { type: "h2", text: "Ways to price a stall" },
    {
      type: "ul",
      items: [
        "Per stall size: the same rate for every stall of the same area, with a few premium positions priced higher.",
        "By zone: a front zone, a middle zone and a back zone, each with its own rate.",
        "Packages: a stall plus furniture, power and a listing on the event page, so exhibitors compare one number.",
      ],
    },
    {
      type: "p",
      text: "Whichever you choose, write down what a price includes. It saves you the \"I thought power was included\" conversation at the venue.",
    },
    { type: "h2", text: "Set rules exhibitors can follow" },
    {
      type: "ul",
      items: [
        "Booking deadline and the date the plan is final.",
        "How long a stall is held while payment is pending.",
        "Cancellation and refund terms, written before the first booking.",
        "Whether you review exhibitors before they can book, for example to keep out competitors of a sponsor or unrelated businesses.",
      ],
    },
    { type: "h2", text: "Let exhibitors choose their own stall" },
    {
      type: "p",
      text: "When exhibitors pick a stall on a published plan, the position is clear and the booking is recorded the moment it is made. Taking bookings by phone or message makes you the bottleneck and makes double-booking likely. If you do take a booking by phone, enter it straight away so the plan is always current.",
    },
    { type: "h2", text: "Collect payment at booking" },
    {
      type: "p",
      text: "A held stall with no payment blocks a paying exhibitor. Ask for payment when the stall is booked, or set a short hold with a clear expiry after which the stall goes back on sale.",
    },
    { type: "h2", text: "Review before the show" },
    {
      type: "ul",
      items: [
        "Check that every confirmed booking has a stall number and a contact person.",
        "Send each exhibitor their stall number, set-up times and entry arrangements.",
        "Keep a short list of waiting exhibitors for stalls that free up.",
      ],
    },
    {
      type: "callout",
      text: "Say on your price list whether tax is included. How tax applies to stall fees depends on your business, so check with an accountant before you publish prices.",
    },
  ],
  faqs: [
    {
      question: "How do I avoid double-booking a stall?",
      answer:
        "Take every booking in one system that marks a stall as taken the moment it is booked, rather than keeping a spreadsheet and phone calls in parallel.",
    },
  ],
  related: [
    { label: "How exhibitions work on ExhibitTix", to: "/how-exhibitions-work" },
    { label: "For exhibitors", to: "/exhibitors" },
  ],
};
