import { useEffect, useState } from "react";
import { MapPinned } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/apiClient";
import { useEventTicketTypes, useUpdateEventTicketType, type OrganizerEventTicket } from "@/hooks/useEventTickets";
import { useQueryClient } from "@tanstack/react-query";

const parseZones = (text: string) => text.split(",").map((zone) => zone.trim()).filter(Boolean);

function Row({ eventId, ticket }: { eventId: string; ticket: OrganizerEventTicket }) {
  const update = useUpdateEventTicketType(eventId);
  const queryClient = useQueryClient();
  const saved = (ticket.accessZones ?? []).join(", ");
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const dirty = text.trim() !== saved;

  const save = async () => {
    try {
      await update.mutateAsync({ id: ticket.id, data: { accessZones: parseZones(text) } });
      await queryClient.invalidateQueries({ queryKey: ["event-ticket-check-in-zones", eventId] });
      toast.success("Ticket access saved.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "We couldn't save that. Please try again.");
    }
  };

  return (
    <li className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-end">
      <span className="text-sm font-medium">{ticket.name}</span>
      <div className="grid gap-1">
        <Label htmlFor={`zones-${ticket.id}`} className="text-xs text-muted-foreground">Works in (comma separated, empty = everywhere)</Label>
        <Input id={`zones-${ticket.id}`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Concert hall, Expo ground" maxLength={260} />
      </div>
      <Button size="sm" variant="outline" onClick={save} disabled={!dirty || update.isPending}>{update.isPending ? "Saving..." : "Save"}</Button>
    </li>
  );
}

/**
 * For an event with more than one area (a concert hall and an expo ground, say): which area each ticket type
 * works in. The scanner then asks which entrance it is, and turns tickets away from areas they don't include.
 */
export default function TicketZonesCard({ eventId }: { eventId: string }) {
  const { data: tickets, isError } = useEventTicketTypes(eventId);
  const active = (tickets ?? []).filter((ticket) => ticket.status !== "ARCHIVED");
  if (isError || active.length === 0) return null;
  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-4" aria-labelledby="ticket-zones-title">
      <div>
        <h2 id="ticket-zones-title" className="flex items-center gap-2 font-semibold"><MapPinned className="h-4 w-4" aria-hidden="true" />Areas and ticket access</h2>
        <p className="text-sm text-muted-foreground">
          Hosting more than one area, such as a concert hall and an expo ground? Name the areas each ticket works in. Leave it empty for tickets that work everywhere.
        </p>
      </div>
      <ul className="space-y-3">
        {active.map((ticket) => <Row key={ticket.id} eventId={eventId} ticket={ticket} />)}
      </ul>
    </section>
  );
}
