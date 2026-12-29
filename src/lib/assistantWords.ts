import { formatMoney } from "@/lib/money";

/** The words around an answer of the expo assistant, in the three languages it replies in. The facts come from the server. */

export type AssistantLanguage = "en" | "hi" | "gu";
export type Dropped = "dates" | "price" | "size" | "place";
export interface AssistantExpo { kind: "event" | "listing"; path: string; name: string; startDate: string; endDate: string; venue: string | null; city: string | null; ticket: { from: number; soldOut: boolean } | null }
export interface AssistantStalls { path: string; name: string; startDate: string; endDate: string; venue: string | null; city: string | null; free: number; priceFrom: number; priceTo: number; sizes: string[] }
export interface AssistantExhibitor { path: string; company: string; shows: string; expo: string; startDate: string; endDate: string; city: string | null; stall: string | null }
export interface Understood { words: string[]; place: string | null; dateFrom: string | null; dateTo: string | null; freeEntry: boolean; maxPrice: number | null; size: string | null; stallType: string | null }
export type AssistantAnswer = { language: AssistantLanguage; understood: Understood } & (
  | { about: "expos"; total: number; expos: AssistantExpo[]; dropped: Dropped[] }
  | { about: "stalls"; total: number; stalls: AssistantStalls[]; dropped: Dropped[] }
  | { about: "exhibitors"; total: number; exhibitors: AssistantExhibitor[]; dropped: Dropped[] }
  | { about: "help"; topic: string }
  | { about: "other" }
);

interface Words {
  expos: (n: number) => string;
  stalls: (n: number) => string;
  exhibitors: (n: number) => string;
  without: (what: string) => string;
  dropped: Record<Dropped, string>;
  and: string;
  nothing: string;
  other: string;
  help: string;
  searched: string;
  freeEntry: string;
  upTo: (price: string) => string;
  ticketsFrom: (price: string) => string;
  soldOut: string;
  ownWebsite: string;
  freeStalls: (n: number) => string;
  stall: (code: string) => string;
  from: (day: string) => string;
  until: (day: string) => string;
}

export const ASSISTANT_WORDS: Record<AssistantLanguage, Words> = {
  en: {
    expos: (n) => (n === 1 ? "1 expo found" : `${n} expos found`),
    stalls: (n) => (n === 1 ? "1 expo has stalls like this free" : `${n} expos have stalls like this free`),
    exhibitors: (n) => (n === 1 ? "1 exhibitor found" : `${n} exhibitors found`),
    without: (what) => `Nothing matches everything you asked. This is what we found without the ${what}.`,
    dropped: { dates: "dates", price: "price", size: "stall size or type", place: "place" },
    and: "and",
    nothing: "Nothing found for this. Try another industry or city.",
    other: "Here you can find expos, stalls and exhibitors, or ask how ExhibitTix works.",
    help: "This page answers it:",
    searched: "Searched",
    freeEntry: "Free entry",
    upTo: (price) => `up to ${price}`,
    ticketsFrom: (price) => `Tickets from ${price}`,
    soldOut: "Sold out",
    ownWebsite: "Tickets on their own website",
    freeStalls: (n) => (n === 1 ? "1 stall free" : `${n} stalls free`),
    stall: (code) => `Stall ${code}`,
    from: (day) => `from ${day}`,
    until: (day) => `until ${day}`,
  },
  hi: {
    expos: (n) => (n === 1 ? "1 एक्सपो मिला" : `${n} एक्सपो मिले`),
    stalls: (n) => `${n} एक्सपो में ऐसे स्टॉल खाली हैं`,
    exhibitors: (n) => (n === 1 ? "1 प्रदर्शक मिला" : `${n} प्रदर्शक मिले`),
    without: (what) => `आपकी सभी शर्तों से मेल खाता कुछ नहीं मिला। ${what} के बिना यह मिला।`,
    dropped: { dates: "तारीख", price: "कीमत", size: "स्टॉल के साइज़ या प्रकार", place: "जगह" },
    and: "और",
    nothing: "इसके लिए कुछ नहीं मिला। कोई दूसरा उद्योग या शहर आज़माएँ।",
    other: "यहाँ आप एक्सपो, स्टॉल और प्रदर्शक ढूँढ सकते हैं, या पूछ सकते हैं कि ExhibitTix कैसे काम करता है।",
    help: "इसका जवाब इस पेज पर है:",
    searched: "खोजा गया",
    freeEntry: "मुफ़्त प्रवेश",
    upTo: (price) => `${price} तक`,
    ticketsFrom: (price) => `टिकट ${price} से`,
    soldOut: "टिकट ख़त्म",
    ownWebsite: "टिकट उनकी अपनी वेबसाइट पर",
    freeStalls: (n) => `${n} स्टॉल खाली`,
    stall: (code) => `स्टॉल ${code}`,
    from: (day) => `${day} से`,
    until: (day) => `${day} तक`,
  },
  gu: {
    expos: (n) => (n === 1 ? "1 એક્સ્પો મળ્યો" : `${n} એક્સ્પો મળ્યા`),
    stalls: (n) => `${n} એક્સ્પોમાં આવા સ્ટોલ ખાલી છે`,
    exhibitors: (n) => (n === 1 ? "1 પ્રદર્શક મળ્યા" : `${n} પ્રદર્શકો મળ્યા`),
    without: (what) => `તમારી બધી શરતો સાથે કંઈ મળ્યું નથી. ${what} વગર આ મળ્યું.`,
    dropped: { dates: "તારીખ", price: "કિંમત", size: "સ્ટોલની સાઇઝ કે પ્રકાર", place: "સ્થળ" },
    and: "અને",
    nothing: "આ માટે કંઈ મળ્યું નથી. બીજો ઉદ્યોગ કે શહેર અજમાવો.",
    other: "અહીં તમે એક્સ્પો, સ્ટોલ અને પ્રદર્શકો શોધી શકો છો, અથવા ExhibitTix કેવી રીતે કામ કરે છે તે પૂછી શકો છો.",
    help: "આનો જવાબ આ પેજ પર છે:",
    searched: "શોધ્યું",
    freeEntry: "મફત પ્રવેશ",
    upTo: (price) => `${price} સુધી`,
    ticketsFrom: (price) => `ટિકિટ ${price} થી`,
    soldOut: "ટિકિટ પૂરી થઈ ગઈ",
    ownWebsite: "ટિકિટ તેમની પોતાની વેબસાઇટ પર",
    freeStalls: (n) => `${n} સ્ટોલ ખાલી`,
    stall: (code) => `સ્ટોલ ${code}`,
    from: (day) => `${day} થી`,
    until: (day) => `${day} સુધી`,
  },
};

// Dates and prices keep 0-9 in every language: that is how they are printed on tickets.
const LOCALE: Record<AssistantLanguage, string> = { en: "en-IN", hi: "hi-IN-u-nu-latn", gu: "gu-IN-u-nu-latn" };
const at = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** "10 Feb 2027" or "10 Feb 2027 – 12 Feb 2027", with the month in the reply's language. */
export function assistantDates(language: AssistantLanguage, start: string, end: string): string {
  const day = (iso: string, year: boolean) => new Intl.DateTimeFormat(LOCALE[language], { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }).format(at(iso));
  return start === end ? day(start, true) : `${day(start, start.slice(0, 4) !== end.slice(0, 4))} – ${day(end, true)}`;
}

export const priceRange = (from: number, to: number) => (from === to ? formatMoney(from) : `${formatMoney(from)} – ${formatMoney(to)}`);

export function ticketWords(language: AssistantLanguage, expo: Pick<AssistantExpo, "kind" | "ticket">): string | null {
  const words = ASSISTANT_WORDS[language];
  if (expo.kind === "listing") return words.ownWebsite;
  if (!expo.ticket) return null;
  if (expo.ticket.soldOut) return words.soldOut;
  return expo.ticket.from === 0 ? words.freeEntry : words.ticketsFrom(formatMoney(expo.ticket.from));
}

/** The first line of an answer. */
export function headline(answer: AssistantAnswer): string {
  const words = ASSISTANT_WORDS[answer.language];
  if (answer.about === "help") return words.help;
  if (answer.about === "other") return words.other;
  if (answer.total === 0) return words.nothing;
  if (answer.dropped.length > 0) return words.without(answer.dropped.map((d) => words.dropped[d]).join(` ${words.and} `));
  return words[answer.about](answer.total);
}

/** What was searched for, so a misunderstood question is easy to notice. */
export function searchedFor({ language, understood: u }: Pick<AssistantAnswer, "language" | "understood">): string {
  const words = ASSISTANT_WORDS[language];
  const dates = u.dateFrom && u.dateTo ? assistantDates(language, u.dateFrom, u.dateTo) : u.dateFrom ? words.from(assistantDates(language, u.dateFrom, u.dateFrom)) : u.dateTo ? words.until(assistantDates(language, u.dateTo, u.dateTo)) : null;
  return [u.words.join(", "), u.place, dates, u.freeEntry ? words.freeEntry : null, u.maxPrice !== null ? words.upTo(formatMoney(u.maxPrice)) : null, u.size, u.stallType].filter(Boolean).join(" · ");
}
