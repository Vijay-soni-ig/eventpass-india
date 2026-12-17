import { useMemo, useState } from "react";
import { Armchair } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/apiClient";
import { useBlockSeats, useGenerateSeats, useRemoveSeats, useTicketTypeSeats } from "@/hooks/useEventSeats";
import { groupSeats, parseRowSpecs } from "@/lib/seatMap";
import type { OrganizerEventTicket } from "@/hooks/useEventTickets";

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : "We couldn't save that. Please try again.");

function SeatsForType({ eventId, ticket }: { eventId: string; ticket: OrganizerEventTicket }) {
  const { data: seats, isLoading, isError } = useTicketTypeSeats(ticket.id);
  const generate = useGenerateSeats(eventId, ticket.id);
  const block = useBlockSeats(eventId, ticket.id);
  const remove = useRemoveSeats(eventId, ticket.id);
  const [section, setSection] = useState("Stalls");
  const [rowsText, setRowsText] = useState("A:10, B:10, C:10");
  const [accessible, setAccessible] = useState("1");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const sections = useMemo(() => groupSeats(seats ?? []), [seats]);

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading seats...</p>;
  if (isError) return <p className="text-sm text-muted-foreground">Seats could not be loaded.</p>;
  const total = seats?.length ?? 0;

  const create = async () => {
    const parsed = parseRowSpecs(rowsText);
    if (parsed.error) { toast.error(parsed.error); return; }
    if (!section.trim()) { toast.error("Name the section, for example Stalls or Balcony."); return; }
    try {
      const result = await generate.mutateAsync({ section: section.trim(), rows: parsed.rows, accessibleSeatsPerRow: Number(accessible) || 0 });
      toast.success(`${result.created} seats added. Capacity is now ${result.capacity}.`);
    } catch (err) { toast.error(errorText(err)); }
  };

  const toggle = async (seatId: string, blocked: boolean) => {
    try { await block.mutateAsync({ seatIds: [seatId], blocked }); }
    catch (err) { toast.error(errorText(err)); }
  };

  const removeAll = async () => {
    try { await remove.mutateAsync(undefined); setConfirmRemove(false); toast.success("Seats removed."); }
    catch (err) { toast.error(errorText(err)); setConfirmRemove(false); }
  };

  const addForm = (
    <div className="grid gap-3 sm:grid-cols-[1fr_2fr_6rem_auto] sm:items-end">
      <div className="grid gap-1"><Label htmlFor={`seat-section-${ticket.id}`} className="text-xs text-muted-foreground">Section</Label><Input id={`seat-section-${ticket.id}`} value={section} onChange={(e) => setSection(e.target.value)} maxLength={40} /></div>
      <div className="grid gap-1"><Label htmlFor={`seat-rows-${ticket.id}`} className="text-xs text-muted-foreground">Rows and seats (row:seats, comma separated)</Label><Input id={`seat-rows-${ticket.id}`} value={rowsText} onChange={(e) => setRowsText(e.target.value)} placeholder="A:10, B:10, C:12" /></div>
      <div className="grid gap-1"><Label htmlFor={`seat-acc-${ticket.id}`} className="text-xs text-muted-foreground">Accessible per row</Label><Input id={`seat-acc-${ticket.id}`} type="number" min={0} max={10} value={accessible} onChange={(e) => setAccessible(e.target.value)} /></div>
      <Button size="sm" onClick={create} disabled={generate.isPending}>{generate.isPending ? "Adding..." : "Add seats"}</Button>
    </div>
  );
  if (total === 0) return addForm;

  const open = (seats ?? []).filter((seat) => seat.state === "available").length;
  const sold = (seats ?? []).filter((seat) => seat.state === "taken").length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{total} seats: {open} free, {sold} sold or held, {total - open - sold} off sale. Click a free seat to take it off sale (a broken seat, the sound desk) and click again to put it back.</p>
      {sections.map((group) => (
        <div key={group.section} className="space-y-1">
          <p className="text-sm font-semibold">{group.section}</p>
          <div className="overflow-x-auto pb-2">
            <div className="inline-grid gap-1">
              {group.rows.map((row) => (
                <div key={row.row} className="flex items-center gap-1">
                  <span className="w-8 shrink-0 text-xs text-muted-foreground" aria-hidden="true">{row.row}</span>
                  {row.seats.map((seat) => (
                    <button
                      key={seat.id}
                      type="button"
                      disabled={seat.state === "taken" || block.isPending}
                      aria-label={`${group.section}, row ${row.row}, seat ${seat.number}, ${seat.state === "available" ? "on sale" : seat.state === "blocked" ? "off sale" : "sold or held"}`}
                      aria-pressed={seat.state === "blocked"}
                      onClick={() => void toggle(seat.id, seat.state !== "blocked")}
                      className={`h-9 w-9 shrink-0 rounded border text-xs ${seat.state === "available" ? "bg-background hover:border-primary" : seat.state === "blocked" ? "bg-destructive/10 text-destructive line-through" : "cursor-not-allowed bg-muted text-muted-foreground"}`}
                    >{seat.number}</button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      ))}
      <details className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">Add another section (for example an extra balcony)</summary>
        <div className="pt-3">{addForm}</div>
      </details>
      {sold === 0 && (confirmRemove
        ? <div className="flex flex-wrap items-center gap-2 text-sm"><span>Remove all {total} seats of this ticket?</span><Button size="sm" variant="destructive" onClick={removeAll} disabled={remove.isPending}>Remove seats</Button><Button size="sm" variant="outline" onClick={() => setConfirmRemove(false)}>Keep them</Button></div>
        : <Button size="sm" variant="outline" onClick={() => setConfirmRemove(true)}>Remove seats</Button>)}
    </div>
  );
}

/**
 * For a theatre or auditorium: lay out the seats of a ticket type (rows and seat counts). Visitors then pick seats on
 * a map when they buy, and the ticket carries the seat. Seats can only be laid out before the first sale.
 */
export default function SeatLayoutCard({ eventId, tickets }: { eventId: string; tickets: OrganizerEventTicket[] }) {
  const active = tickets.filter((ticket) => ticket.status !== "ARCHIVED");
  if (active.length === 0) return null;
  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-4" aria-labelledby="seat-layout-title">
      <div>
        <h2 id="seat-layout-title" className="flex items-center gap-2 font-semibold"><Armchair className="h-4 w-4" aria-hidden="true" />Seat map</h2>
        <p className="text-sm text-muted-foreground">Selling by seat? Add rows and seats to a ticket type. Each ticket type is its own price band, such as Stalls and Balcony. Seats that exist are never moved, and you can add new sections later. A ticket type that already sold without seats can't become seated; create a new one for that.</p>
      </div>
      <ul className="space-y-5">
        {active.map((ticket) => (
          <li key={ticket.id} className="space-y-2"><p className="text-sm font-medium">{ticket.name}</p><SeatsForType eventId={eventId} ticket={ticket} /></li>
        ))}
      </ul>
    </section>
  );
}
