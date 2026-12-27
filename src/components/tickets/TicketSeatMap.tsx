import { lazy, Suspense, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye } from "lucide-react";
import { LoadBoundary } from "@/components/LoadBoundary";
import HallSketch from "@/components/events/HallSketch";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/apiClient";
import { placeSeats, type MapSeat, type SeatLayout } from "@/lib/seatMap";

const SeatViewDialog = lazy(() => import("@/components/events/SeatViewDialog"));

interface TicketSeat {
  seatId: string;
  label: string;
  /** How to walk to the seat, in short sentences. */
  directions: string[];
  /** The other seats of the same booking this person holds. */
  alsoMine: string[];
  seats: Array<Omit<MapSeat, "state">>;
  layout: SeatLayout;
}

/** Helps the holder of a ticket find the seat inside the hall: in words, on a small map, and by the view from it. */
export default function TicketSeatMap({ ticketId }: { ticketId: string }) {
  const { data } = useQuery({ queryKey: ["event-ticket", ticketId, "seat"], queryFn: () => api.get<{ seat: TicketSeat | null }>(`/api/event-tickets/${ticketId}/seat`).then((answer) => answer.seat) });
  const [near, setNear] = useState(false);
  const [viewing, setViewing] = useState(false);
  const seats = useMemo(() => (data?.seats ?? []).map((seat): MapSeat => ({ ...seat, state: "available" })), [data]);
  // The seat's name is on the ticket already, so nothing is said when the hall can't be shown.
  if (!data) return null;
  const others = new Set(data.alsoMine);
  const canView = data.layout.seatViewEnabled;

  return (
    <section aria-labelledby="find-seat" className="space-y-3 rounded-3xl border border-border bg-card p-6 [break-inside:avoid]">
      <div>
        <h2 id="find-seat" className="font-display text-lg font-semibold">Find your seat</h2>
        <p className="font-medium">{data.label}</p>
        {data.directions.map((step) => <p key={step} className="text-sm text-muted-foreground">{step}</p>)}
      </div>
      <ToggleGroup type="single" variant="outline" className="justify-start print:hidden" aria-label="How much of the hall to show" value={near ? "near" : "hall"} onValueChange={(value) => { if (value) setNear(value === "near"); }}>
        <ToggleGroupItem value="hall" className="min-h-11 md:min-h-0">Whole hall</ToggleGroupItem>
        <ToggleGroupItem value="near" className="min-h-11 md:min-h-0">Around my seat</ToggleGroupItem>
      </ToggleGroup>
      <HallSketch
        seats={seats} layout={data.layout} marked={data.seatId} around={near} className="max-h-[28rem]"
        label={near ? `The seats around ${data.label}.` : `Map of the hall with ${data.label} marked.`}
        seatClass={(seat) => (seat.id === data.seatId ? "fill-primary stroke-primary" : others.has(seat.id) ? "fill-primary/40 stroke-primary" : "fill-muted-foreground/25 stroke-transparent")}
      />
      <ul className="flex flex-wrap gap-4 text-sm text-muted-foreground" aria-label="Marks on the map">
        <li className="flex items-center gap-2"><span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-foreground"><span className="h-2.5 w-2.5 rounded-sm bg-primary" /></span>This ticket's seat</li>
        {others.size > 0 && <li className="flex items-center gap-2"><span aria-hidden="true" className="h-4 w-4 rounded-sm border border-primary bg-primary/40" />Your other {others.size === 1 ? "seat" : "seats"} in this booking</li>}
      </ul>
      {canView && <Button type="button" variant="outline" className="print:hidden" onClick={() => setViewing(true)}><Eye className="mr-2 h-4 w-4" aria-hidden="true" />See the view from your seat</Button>}
      {viewing && (
        <LoadBoundary fallback={<p role="alert" className="text-sm text-destructive">The view couldn't be loaded. Check your connection and reload the page.</p>}>
          <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading the view...</p>}>
            <SeatViewDialog seats={placeSeats(seats, data.layout)} layout={data.layout} seatIds={[data.seatId]} onClose={() => setViewing(false)} />
          </Suspense>
        </LoadBoundary>
      )}
    </section>
  );
}
