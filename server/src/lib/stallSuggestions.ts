/** What a visitor looks for, matched to what exhibitors say they show. Plain word matching: no guessing, and the reason is always shown. */
export const MAX_LOOKING_FOR = 10;
export const MAX_LOOKING_FOR_LENGTH = 40;

/** Words half the hall has: on their own they say nothing about what someone looks for. */
export const COMMON = new Set(["and", "for", "the", "with", "from", "machine", "machinery", "equipment", "product", "service", "solution", "system", "industry", "industrial", "supply", "other"]);

/** "Packing machines" → ["packing", "machine"]: lower case, no plurals. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word.length > 1)
    .map((word) => (word.length > 4 && word.endsWith("ies") ? `${word.slice(0, -3)}y` : word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}

export interface StallCandidate { companyName: string | null; businessType: string | null; products: string | null }
export interface StallMatch { score: number; matched: string }

/**
 * How well one exhibitor fits. A product that holds every word of a wish counts most; one distinctive shared word
 * counts a little ("machine" alone does not: half the hall has machines). Null when nothing fits.
 */
export function matchStall(lookingFor: string[], stall: StallCandidate): StallMatch | null {
  const offers = [...(stall.products?.split(",") ?? []), ...(stall.businessType ? [stall.businessType] : [])].map((text) => text.trim()).filter(Boolean);
  let score = 0;
  let best: { points: number; text: string } | null = null;
  for (const wish of lookingFor) {
    const wanted = words(wish);
    if (wanted.length === 0) continue;
    let top: { points: number; text: string } | null = null;
    for (const offer of offers) {
      const has = new Set(words(offer));
      const shared = wanted.filter((word) => has.has(word));
      const points = shared.length === wanted.length ? 10 : shared.some((word) => word.length > 3 && !COMMON.has(word)) ? 3 : 0;
      if (points > 0 && (!top || points > top.points)) top = { points, text: offer };
    }
    if (!top) continue;
    score += top.points;
    if (!best || top.points > best.points) best = top;
  }
  return best ? { score, matched: best.text } : null;
}

/** The best matches first; equal ones keep the order they came in. */
export function suggestStalls<T extends StallCandidate>(lookingFor: string[], stalls: T[], limit: number): Array<T & { matched: string }> {
  return stalls
    .map((stall) => ({ stall, match: matchStall(lookingFor, stall) }))
    .filter((row): row is { stall: T; match: StallMatch } => row.match !== null)
    .sort((a, b) => b.match.score - a.match.score)
    .slice(0, limit)
    .map(({ stall, match }) => ({ ...stall, matched: match.matched }));
}
