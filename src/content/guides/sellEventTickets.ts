import type { Guide } from "./types";

export const sellEventTickets: Guide = {
  slug: "how-to-sell-event-tickets-online",
  title: "How to sell event tickets online and manage entry on the day",
  description:
    "Set ticket types and limits, sell online, send QR tickets, and check visitors in quickly on the day, with a plan for refunds and duplicates.",
  category: "Ticketing",
  status: "published",
  publishedOn: "2026-12-22",
  updatedOn: "2026-12-22",
  blocks: [
    {
      type: "p",
      text: "Online ticketing replaces cash at the gate and screenshots of payments. Done well, it also tells you how many people are coming before the day, which helps you plan staff, space and supplies.",
    },
    { type: "h2", text: "Choose your ticket types" },
    {
      type: "ul",
      items: [
        "General entry: the standard ticket for the public.",
        "Trade or business pass: free or priced differently, for buyers in your industry.",
        "Day or full-event ticket: if the event runs for several days, say clearly which days each ticket covers.",
        "Group or early-bird tickets: use sparingly, with an end date, so they do not confuse the price.",
      ],
    },
    { type: "h2", text: "Set limits that match the venue" },
    {
      type: "p",
      text: "Set a limit for each ticket type, and make sure they do not add up to more than what the venue can safely hold, not to what you hope to sell. The system should enforce limits on its own when two people buy the last ticket at the same time.",
    },
    { type: "h2", text: "Make the event page do the selling" },
    {
      type: "ul",
      items: [
        "Dates, opening hours and the full address with a map link.",
        "What the visitor will see: exhibitors, talks, demonstrations.",
        "Price, what the ticket includes and the refund terms, before checkout.",
      ],
    },
    { type: "h2", text: "Entry on the day" },
    {
      type: "p",
      text: "Each paid ticket carries a QR code. At the gate, scanning checks that the ticket belongs to this event, has been paid for, is not cancelled or refunded and has not already been used. A second scan of a used ticket should be refused, so a shared screenshot does not let a second person in. At an event that runs for several days, the same visitor may need to come back, so check how your ticketing system handles return visits.",
    },
    {
      type: "ul",
      items: [
        "Put more than one scanner at the gate when you expect a rush at opening.",
        "Keep a separate lane for visitors who need help, so a problem does not hold up the queue.",
        "Test the scanning devices and the network at the venue the day before.",
      ],
    },
    { type: "h2", text: "Refunds and changes" },
    {
      type: "p",
      text: "Decide your refund terms before you sell the first ticket and show them at checkout. If you cancel the event, every buyer expects a refund, so know in advance how that will work.",
    },
    {
      type: "callout",
      text: "Taxes on ticket sales depend on your business and the event. Check with an accountant what applies to you.",
    },
  ],
  faqs: [
    {
      question: "What stops one ticket being used by two people?",
      answer:
        "On ExhibitTix, a ticket for a one-day event can be checked in once. A second scan is refused and recorded. If the visitor chose a day when buying, the ticket is good for one day in total. An all-days ticket, or a ticket for another event that runs several days, can be used once per day. If you limit tickets to entry zones, it can be used once per zone each day.",
    },
  ],
  related: [
    { label: "How ticket booking works", to: "/how-booking-works" },
    { label: "See plans and pricing", to: "/pricing" },
  ],
};
