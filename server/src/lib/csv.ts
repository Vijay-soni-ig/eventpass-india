/**
 * Escape a CSV cell and neutralize spreadsheet formula injection.
 *
 * Prefixing formula-like values with an apostrophe makes visitor-controlled
 * text inert when an exported CSV is opened in common spreadsheet software.
 * A plain negative number ("-23.60") is no formula and stays a number, so a column of money still adds up.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? "");
  let firstMeaningfulIndex = 0;

  // Avoid a control-character regular expression so this helper passes
  // ESLint's no-control-regex rule while still skipping ASCII controls/spaces.
  while (
    firstMeaningfulIndex < raw.length &&
    raw.charCodeAt(firstMeaningfulIndex) <= 0x20
  ) {
    firstMeaningfulIndex += 1;
  }

  const firstMeaningfulCharacter = raw[firstMeaningfulIndex];
  const isFormula =
    (firstMeaningfulCharacter === "=" ||
      firstMeaningfulCharacter === "+" ||
      firstMeaningfulCharacter === "-" ||
      firstMeaningfulCharacter === "@") &&
    !/^-\d+(\.\d+)?$/.test(raw);
  const safe = isFormula ? "'" + raw : raw;

  return "\"" + safe.replace(/"/g, '""') + "\"";
}

const IST_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** A time as organizers read it: Indian time, "2026-12-31 17:55". Empty for a missing value. Label the column "(IST)". */
export function formatIstDateTime(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const get = (type: string) => IST_PARTS.formatToParts(date).find((part) => part.type === type)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")} ${hour}:${get("minute")}`;
}
