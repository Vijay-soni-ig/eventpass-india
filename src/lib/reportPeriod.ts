import { formatShortDate } from "@/lib/dateFormat";
import { joinDates } from "@/lib/dateRange";

/** The dates (and what they are about) a report link asks for: `?from=2026-11-01&to=2026-11-05`. */
export interface ReportPeriod { from: string | null; to: string | null }

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function periodFromParams(params: URLSearchParams): ReportPeriod | null {
  const day = (key: string) => { const value = params.get(key) ?? ""; return DAY.test(value) && !Number.isNaN(Date.parse(value)) ? value : null; };
  const period = { from: day("from"), to: day("to") };
  return period.from || period.to ? period : null;
}

/** "1–5 Nov 2026", "5 Nov 2026", "since 1 Nov 2026" or "up to 5 Nov 2026". */
export function periodWords({ from, to }: ReportPeriod): string {
  if (from && to) return from === to ? formatShortDate(from) : joinDates(formatShortDate(from), formatShortDate(to));
  return from ? `since ${formatShortDate(from)}` : `up to ${formatShortDate(to)}`;
}

/** Adds the limits of a report link to an endpoint's query string. */
export function withReportLimits(query: string, params: URLSearchParams, keys: readonly string[]): string {
  const next = new URLSearchParams(query);
  for (const key of keys) { const value = params.get(key); if (value) next.set(key, value); }
  const text = next.toString();
  return text ? `?${text}` : "";
}

/** The page's own link without those limits. */
export function withoutReportLimits(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of ["from", "to", "type", "dates"]) next.delete(key);
  return next;
}
