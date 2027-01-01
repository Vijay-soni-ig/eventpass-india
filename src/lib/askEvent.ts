import { formatMoney } from "@/lib/money";
import { periodWords, type ReportPeriod } from "@/lib/reportPeriod";
import { sourceLabel } from "@/lib/trafficSource";

export type AskUnit = "count" | "money" | "percent";
export interface AskNumber { label: string; value: number; unit: AskUnit }
export interface AskChart { kind: "days" | "months" | "bars" | "links"; unit: AskUnit; rows: Array<{ label: string; value: number }>; more: number }
export type AskAnswer =
  | { kind: "answer"; event: string | null; period: ReportPeriod | null; datesLeftOut: boolean; main: AskNumber; others: AskNumber[]; chart: AskChart | null; report: { label: string; path: string } }
  | { kind: "which_event"; events: Array<{ value: string; name: string; startDate: string | null }>; choice: unknown }
  | { kind: "no_event" }
  | { kind: "no_permission"; what: string }
  | { kind: "analytics_off"; path: string }
  | { kind: "cannot" };

export const askValue = (value: number, unit: AskUnit) => (unit === "money" ? formatMoney(value) : unit === "percent" ? `${value}%` : value.toLocaleString("en-IN"));
/** "stalls sold", or "stall sold" when it is one. */
export const askLabel = ({ label, value, unit }: AskNumber) => (unit === "count" && value === 1 ? label.replace(/^(stall|ticket|exhibitor|registration|application)s\b/, "$1") : label);
export const askNumber = (number: AskNumber) => `${askValue(number.value, number.unit)} ${askLabel(number)}`;

/** What the number covers: "Surat Textile Expo · 1–5 Nov 2026". */
export function askScope(answer: Extract<AskAnswer, { kind: "answer" }>): string {
  const time = answer.period ? periodWords(answer.period) : "up to now";
  return `${answer.event ?? "All your events"} · ${time}`;
}

/** The name under or beside a bar. */
export function askBarName(kind: AskChart["kind"], label: string): string {
  if (kind === "links") return sourceLabel(label || null);
  if (kind === "bars") return label;
  const date = new Date(`${kind === "months" ? `${label}-01` : label}T00:00:00`);
  return date.toLocaleDateString("en-IN", kind === "months" ? { month: "short", year: "numeric" } : { day: "numeric", month: "short" });
}

/** One sentence for the bars of days or months: the best one. Null when there is none. */
export function askBest(chart: AskChart): string | null {
  const best = chart.rows.reduce((top, row) => (row.value > top.value ? row : top), chart.rows[0]);
  return best.value > 0 ? `Most ${chart.kind === "months" ? "in" : "on"} ${askBarName(chart.kind, best.label)}: ${askValue(best.value, chart.unit)}` : null;
}
