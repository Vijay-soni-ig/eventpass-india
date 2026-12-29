import { joinDates } from "@/lib/dateRange";
import type { EventSummary } from "@/hooks/useEvents";
import { formatInr } from "@/lib/eventLifecycleConfirm";

export interface EventKpi {
  key: string;
  label: string;
  value: string;
  hint?: string;
}

/**
 * KPI tiles for the organizer event hub (UX review P1 #7). Money is shown only when the server
 * returned it (payment:view); gross and refunds are kept apart rather than mixed into one number.
 */
export function eventKpis(summary: EventSummary, totalStalls?: number): EventKpi[] {
  const sold = summary.tickets.sold;
  const tiles: EventKpi[] = [
    {
      key: "tickets",
      label: "Tickets sold",
      value: sold.toLocaleString("en-IN"),
      hint: summary.tickets.cancelled + summary.tickets.refunded > 0
        ? `${summary.tickets.cancelled + summary.tickets.refunded} cancelled or refunded`
        : undefined,
    },
    {
      key: "registrations",
      label: "Registrations",
      value: summary.registrations.confirmed.toLocaleString("en-IN"),
      hint: summary.registrations.pending > 0 ? `${summary.registrations.pending} pending` : undefined,
    },
    {
      key: "checkins",
      label: "Checked in",
      value: summary.checkIns.toLocaleString("en-IN"),
      hint: sold > 0 ? `of ${sold.toLocaleString("en-IN")} tickets` : undefined,
    },
  ];
  if (summary.money) {
    tiles.push({
      key: "sales",
      label: "Ticket sales",
      value: formatInr(summary.money.grossPaid),
      hint: summary.money.refundedAmount > 0 ? `${formatInr(summary.money.refundedAmount)} refunded` : "Before fees and taxes",
    });
  }
  if (summary.exhibition) {
    tiles.push({
      key: "stalls",
      label: "Stalls booked",
      value: summary.exhibition.confirmedStallBookings.toLocaleString("en-IN"),
      hint: totalStalls ? `of ${totalStalls.toLocaleString("en-IN")} stalls` : undefined,
    });
  }
  return tiles;
}

const DAY = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Event dates are date-only values; format them in UTC so the day never shifts. Day-month-year order. */
export function formatEventRange(start: string | null | undefined, end: string | null | undefined): string {
  if (!start) return "Dates to be announced";
  const from = DAY.format(new Date(start));
  if (!end) return from;
  const to = DAY.format(new Date(end));
  return from === to ? from : joinDates(from, to);
}
