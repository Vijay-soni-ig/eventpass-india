function formatShortDate(value: string | null) {
  if (!value) return null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/** "15 Feb – 18 Feb", a single day when start and end match, or a placeholder when undated. */
export function formatDateRange(start: string | null, end: string | null) {
  const from = formatShortDate(start);
  const to = formatShortDate(end);
  if (!from) return "Date to be announced";
  return to && to !== from ? `${from} – ${to}` : from;
}
