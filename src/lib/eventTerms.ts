/**
 * Organizers type participation terms as free text. Show them as a numbered list:
 * one term per line, ignoring blank lines and any "1." / "2)" / "-" / "•" prefix
 * the organizer already typed so numbers are never doubled.
 */
export function parseTerms(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .split(/\r?\n+/)
    .map((line) => line.trim().replace(/^(?:\d+[.)]|[-•*])\s+/, "").trim())
    .filter(Boolean);
}
