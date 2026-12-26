/** Searching a long list of options (countries, states, thousands of cities) as the user types. */

export interface SearchableOption {
  value: string;
  label: string;
  /** Extra text that should also match, such as a state code or an old spelling. */
  keywords?: string[];
  /** Text that should match too, but only after every match on the label or a keyword, such as what a company sells. */
  related?: string[];
  /** Small right-aligned text, such as an event count. */
  hint?: string;
}

/** Lower case, accents removed, punctuation and runs of spaces collapsed: "Zürich - Old Town" matches "zurich old town". */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** How well `query` matches `text` (both already normalised): 3 = starts with it, 2 = a word starts with it, 1 = contains it, 0 = no match. */
function rank(text: string, query: string): number {
  if (text.startsWith(query)) return 3;
  if (text.includes(` ${query}`)) return 2;
  if (text.includes(query)) return 1;
  return 0;
}

export interface FilteredOptions<T extends SearchableOption> {
  options: T[];
  /** How many matches did not fit under the limit. */
  hidden: number;
}

/**
 * The options that match what was typed, best matches first (then in the original order), at most `limit` of them.
 * With nothing typed the first `limit` options are returned. A very long list is therefore never drawn in full.
 */
export function filterOptions<T extends SearchableOption>(options: T[], query: string, limit = 100): FilteredOptions<T> {
  const needle = normalizeSearch(query);
  if (!needle) return { options: options.slice(0, limit), hidden: Math.max(0, options.length - limit) };

  const scored: Array<{ option: T; score: number; index: number }> = [];
  options.forEach((option, index) => {
    let score = rank(normalizeSearch(option.label), needle);
    if (score < 3 && option.keywords) {
      for (const keyword of option.keywords) score = Math.max(score, rank(normalizeSearch(keyword), needle));
    }
    // Below any label or keyword match, whatever it scores.
    if (score === 0 && option.related) {
      for (const text of option.related) score = Math.max(score, rank(normalizeSearch(text), needle) / 10);
    }
    if (score > 0) scored.push({ option, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return { options: scored.slice(0, limit).map((s) => s.option), hidden: Math.max(0, scored.length - limit) };
}
