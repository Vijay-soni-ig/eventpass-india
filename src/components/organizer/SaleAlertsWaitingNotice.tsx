import { Bell } from "lucide-react";
import { useSaleAlertsWaiting } from "@/hooks/useEventTickets";

/**
 * "N people are waiting for sales to open" on an event's Tickets page (regular events and exhibitions alike).
 * Hidden while nobody is waiting.
 */
export function SaleAlertsWaitingNotice({ eventId, enabled = true }: { eventId: string | undefined; enabled?: boolean }) {
  const waiting = useSaleAlertsWaiting(eventId, enabled).data ?? 0;
  if (waiting <= 0) return null;
  return (
    <div role="status" className="flex gap-3 rounded-lg border bg-muted/50 p-4 text-sm" data-testid="sale-alerts-waiting">
      <Bell className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p>{waiting === 1 ? "1 person is" : `${waiting.toLocaleString("en-IN")} people are`} waiting for sales to open. They get an email as soon as a ticket type goes on sale.</p>
    </div>
  );
}
