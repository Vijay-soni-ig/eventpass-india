import type { Guide } from "./types";

export const runATradeShow: Guide = {
  slug: "how-to-run-a-trade-show-in-india",
  title: "How to run a trade show in India: a step-by-step plan",
  description:
    "A practical plan for first-time and small-team organizers: fix the goal, choose the venue, price stalls and tickets, sell, and run the event day.",
  category: "Planning",
  status: "draft",
  updatedOn: "2026-12-21",
  blocks: [
    {
      type: "p",
      text: "A trade show earns money from two groups at once: exhibitors who pay for stalls, and visitors who come to meet them. Everything below follows from that. If you get exhibitors but no visitors, they will not return next year. If you get visitors but no exhibitors, there is nothing to see.",
    },
    { type: "h2", text: "1. Decide who the show is for" },
    {
      type: "p",
      text: "Write one sentence: \"This show brings [type of buyer] together with [type of seller] in [city] on [dates].\" A narrow show (for example packaging suppliers meeting food manufacturers) is easier to sell to exhibitors than a general one, because they can see who will walk past their stall.",
    },
    { type: "h2", text: "2. Choose the city, venue and dates" },
    {
      type: "ul",
      items: [
        "Ask the venue for the hall area, hall layout, power and loading arrangements, parking and what is included in the rental.",
        "Pick dates that do not clash with larger shows in your industry. Search for them before you commit.",
        "Ask the venue and the local authorities what permissions you need for the kind of show you plan. Requirements differ by city and by venue, so confirm them early rather than assuming.",
      ],
    },
    { type: "h2", text: "3. Work out your costs before you set prices" },
    {
      type: "p",
      text: "List what you will pay for whatever the number of exhibitors: venue, stall construction or shell scheme, power, security, housekeeping, marketing, staff, insurance and payment fees. Divide the total by the number of stalls you realistically expect to sell, not the number the hall could hold. That gives the least you must charge per stall to break even.",
    },
    { type: "h2", text: "4. Price stalls and tickets" },
    {
      type: "ul",
      items: [
        "Price stalls by size and position. Corner stalls and stalls near the entrance usually sell for more than stalls at the back.",
        "Offer an early-booking price with a clear end date so exhibitors decide sooner.",
        "Decide whether visitor tickets are free, paid or both. A free registration gives you contacts to invite back; a paid ticket filters casual visitors out. Many shows offer a free trade pass and a paid general ticket.",
      ],
    },
    { type: "h2", text: "5. Draw the floor plan" },
    {
      type: "p",
      text: "Draw the hall, mark pillars, doors and fire exits first, then place stalls with enough aisle width for crowds. Give every stall a number so exhibitors can refer to it. Publish the plan so exhibitors can pick their own stall, which also moves the \"which stall do I get?\" conversation off your phone.",
    },
    { type: "h2", text: "6. Sell stalls first, then tickets" },
    {
      type: "p",
      text: "Exhibitors decide based on who they expect to meet, so start with them. Contact trade associations, past exhibitors and suppliers in your industry. Once the exhibitor list is firm, use it to sell visitor tickets: \"Meet 60 suppliers in one day\" is a stronger message than \"Come to our show.\"",
    },
    { type: "h2", text: "7. Market to visitors" },
    {
      type: "ul",
      items: [
        "Publish a public event page with dates, venue, the exhibitor list and how to get there.",
        "Ask each exhibitor to invite their own customers. Give them a link to share.",
        "Use WhatsApp, email and trade-association newsletters. Keep every message short, with one link.",
      ],
    },
    { type: "h2", text: "8. Plan the event day" },
    {
      type: "ul",
      items: [
        "Brief your check-in team and test the scanners at the venue the day before.",
        "Have a printed list or a second device ready in case the network drops.",
        "Walk the floor at opening time: power, signage, stall numbers and entrances.",
        "Keep one person free to solve problems rather than assigning every person a fixed task.",
      ],
    },
    { type: "h2", text: "9. Follow up after the show" },
    {
      type: "p",
      text: "Send exhibitors their leads and the visitor numbers within a few days, while the show is fresh. Ask both groups what to change. Book the venue for next year's dates while this year's show is still fresh in everyone's mind.",
    },
    {
      type: "callout",
      text: "This is a general planning guide, not legal, tax or safety advice. Check permissions, safety rules and tax treatment for your show with the venue and a qualified adviser.",
    },
  ],
  faqs: [
    {
      question: "How far ahead should I start planning a trade show?",
      answer:
        "Start with the venue and dates as early as you can, because good halls book up. Open stall bookings well before the show so exhibitors have time to get approval and prepare.",
    },
    {
      question: "Should visitor tickets be free or paid?",
      answer:
        "It depends on your goal. Free registration builds a contact list and fills the hall; paid tickets bring in revenue and filter out casual visitors. Many organizers offer both.",
    },
  ],
  related: [
    { label: "How exhibitions work on ExhibitTix", to: "/how-exhibitions-work" },
    { label: "See plans and pricing", to: "/pricing" },
  ],
};
