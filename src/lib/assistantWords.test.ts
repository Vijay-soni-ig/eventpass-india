import { describe, expect, it } from "vitest";
import { ASSISTANT_WORDS, assistantDates, headline, searchedFor, ticketWords, type AssistantAnswer } from "./assistantWords";

const understood = { words: ["textile"], place: "Surat", dateFrom: null, dateTo: "2027-02-28", freeEntry: false, maxPrice: 40000, size: "3 × 3 m", stallType: null };
const expos = (over: object = {}) => ({ language: "en", understood, about: "expos", total: 2, expos: [], dropped: [], ...over }) as AssistantAnswer;

describe("assistant answers", () => {
  it("says the same facts in every language", () => {
    for (const language of ["en", "hi", "gu"] as const) {
      const dates = assistantDates(language, "2027-02-10", "2027-02-12");
      expect(dates).toMatch(/10 .* – 12 .* 2027/);
      expect(ticketWords(language, { kind: "event", ticket: { from: 1500, soldOut: false } })).toContain("₹1,500");
      expect(headline(expos({ language, total: 7 }))).toContain("7");
      expect(searchedFor(expos({ language }))).toContain("₹40,000");
    }
  });

  it("answers in the asked language, not in English", () => {
    for (const [language, script] of [["hi", /^[^a-z]*$/], ["gu", /^[^a-z]*$/]] as const) {
      const w = ASSISTANT_WORDS[language];
      for (const text of [w.expos(2), w.stalls(2), w.exhibitors(2), w.nothing, w.without(w.dropped.dates), w.help, w.freeEntry, w.soldOut]) expect(text).toMatch(script);
    }
  });

  it("says what was left out, and never calls that a full match", () => {
    expect(headline(expos({ dropped: ["dates", "price"] }))).toBe("Nothing matches everything you asked. This is what we found without the dates and price.");
    expect(headline(expos({ total: 0 }))).toMatch(/Nothing found/);
  });

  it("does not claim to know the price of an expo we only list", () => {
    expect(ticketWords("en", { kind: "listing", ticket: null })).toBe("Tickets on their own website");
    expect(ticketWords("en", { kind: "event", ticket: null })).toBeNull();
    expect(ticketWords("en", { kind: "event", ticket: { from: 0, soldOut: true } })).toBe("Sold out");
  });

  it("shows what was searched for", () => {
    expect(searchedFor(expos())).toBe("textile · Surat · until 28 Feb 2027 · up to ₹40,000 · 3 × 3 m");
  });
});
