/** "13 Feb 2027" and "16 Feb 2027" become "13–16 Feb 2027": what both dates share is said once. */
export function joinDates(from: string, to: string): string {
  const [day, ...rest] = from.split(" ");
  const [lastDay, ...lastRest] = to.split(" ");
  if (rest.join(" ") === lastRest.join(" ")) return `${day}–${lastDay} ${rest.join(" ")}`;
  if (rest.length === 2 && rest[1] === lastRest[1]) return `${day} ${rest[0]} – ${to}`;
  return `${from} – ${to}`;
}

function formatShortDate(value: string | null) {
  if (!value) return null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/** "15–18 Feb", a single day when start and end match, or a placeholder when undated. */
export function formatDateRange(start: string | null, end: string | null) {
  const from = formatShortDate(start);
  const to = formatShortDate(end);
  if (!from) return "Date to be announced";
  return to && to !== from ? joinDates(from, to) : from;
}
