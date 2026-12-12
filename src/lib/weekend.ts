const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The coming Saturday–Sunday (or today–Sunday when it is already the weekend), as YYYY-MM-DD. */
export function weekendRange(today: Date = new Date()): { dateFrom: string; dateTo: string } {
  const day = today.getDay(); // 0 = Sunday … 6 = Saturday
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (day !== 0 && day !== 6) start.setDate(start.getDate() + (6 - day));
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  end.setDate(end.getDate() + (day === 0 ? 0 : 7 - day));
  return { dateFrom: isoDate(start), dateTo: isoDate(end) };
}
