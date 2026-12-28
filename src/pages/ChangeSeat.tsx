import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { toast } from "sonner";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import SeatPicker from "@/components/events/SeatPicker";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import { assignSeats, DEFAULT_SEAT_LAYOUT, describeChoice, dropTakenSeats, shortSeat, type MapSeat, type SeatLayout } from "@/lib/seatMap";

interface SeatChange {
  allowed: boolean;
  message: string | null;
  closesAt: string | null;
  eventId: string;
  eventTitle: string;
  ticketType: { id: string; name: string };
  /** The tickets of this booking that can still move, of the same ticket type. */
  tickets: Array<{ id: string; attendeeName: string; seatLabel: string | null; seatId: string | null }>;
  seats: MapSeat[];
  layout: SeatLayout;
}

/** The holder of a ticket picks another free seat of the same ticket type, for one ticket or the whole booking. */
export default function ChangeSeat() {
  const { ticketId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["event-ticket", ticketId, "seat-change"],
    queryFn: () => api.get<SeatChange>(`/api/event-tickets/${ticketId}/seat-change`),
    enabled: !!ticketId,
    refetchInterval: ({ state }) => (state.data?.allowed ? 10_000 : false),
    refetchOnWindowFocus: "always",
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });
  const { data } = query;
  const [all, setAll] = useState(false);
  // Null until the visitor touches the map: then the seats they have now are the choice.
  const [picked, setPicked] = useState<string[] | null>(null);
  const [lost, setLost] = useState<{ text: string; count: number; seats: MapSeat[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const moved = useRef(false);

  const tickets = useMemo(() => (data?.tickets ?? []).filter((ticket) => all || ticket.id === ticketId), [all, data?.tickets, ticketId]);
  // The seats these tickets sit in now are theirs to keep or to swap.
  const seats = useMemo(() => {
    const own = new Set(tickets.map((ticket) => ticket.seatId));
    return (data?.seats ?? []).map((seat): MapSeat => (own.has(seat.id) ? { ...seat, state: "available" } : seat));
  }, [data?.seats, tickets]);
  const now = tickets.flatMap((ticket) => ticket.seatId ?? []);
  const chosen = picked ?? now;

  useEffect(() => {
    if (!picked || saving || moved.current) return;
    const { kept, lost: gone } = dropTakenSeats(seats, picked);
    if (kept.length === picked.length) return;
    setPicked(kept);
    setLost({ text: gone.length === 1 ? `Seat ${shortSeat(gone[0])} was just taken by someone else.` : `Seats ${describeChoice(gone, gone.map((seat) => seat.id))} were just taken by someone else.`, count: tickets.length, seats: gone });
  }, [picked, saving, seats, tickets.length]);

  const back = `/my-tickets/event/${ticketId}`;
  const page = (content: React.ReactNode) => (
    <div className="min-h-screen bg-background">
      <SeoHead title="Change your seat | ExhibitTix" robots="noindex, nofollow" />
      <Header />
      <main className="container mx-auto max-w-3xl px-4 py-8">
        <Link to={back} className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden="true" />Back to your ticket</Link>
        {content}
      </main>
      <Footer />
    </div>
  );
  if (query.isLoading) return page(<div role="status" aria-label="Loading the hall"><Skeleton className="h-10 w-2/3" /><Skeleton className="mt-4 h-96 w-full" /></div>);
  if (!data) return page(<ErrorState title="Seats unavailable" description={query.error instanceof ApiError ? query.error.message : "We couldn't load the hall. Please try again."} onRetry={() => void query.refetch()} />);
  if (!data.allowed) return page(<div className="space-y-4"><h1 className="font-display text-2xl font-semibold">Change your seat</h1><p role="alert">{data.message}</p><Button asChild variant="outline"><Link to={back}>Back to your ticket</Link></Button></div>);

  const nameOf = (seatId: string | null) => { const seat = seats.find((one) => one.id === seatId); return seat ? shortSeat(seat) : "No seat yet"; };
  const moves = assignSeats(tickets, seats, chosen);
  const changes = (moves ?? []).filter((move) => tickets.find((ticket) => ticket.id === move.ticketId)?.seatId !== move.seatId);

  const choose = (seatIds: string[]) => { setPicked(seatIds); setLost(null); setProblem(""); };
  const confirm = async () => {
    if (!moves || changes.length === 0) return;
    setSaving(true);
    setProblem("");
    try {
      await api.post(`/api/event-tickets/${ticketId}/seat-change`, { moves });
      moved.current = true;
      toast.success(changes.length === 1 ? `Your new seat is ${nameOf(changes[0].seatId)}.` : `Your ${changes.length} tickets have new seats.`);
      await Promise.all([
        ...tickets.map((ticket) => queryClient.invalidateQueries({ queryKey: ["event-ticket", ticket.id] })),
        queryClient.invalidateQueries({ queryKey: ["event-tickets", "mine"] }),
        queryClient.invalidateQueries({ queryKey: ["public-event-seats", data.eventId] }),
      ]);
      navigate(back, { state: { seatChanged: true }, replace: true });
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : "We couldn't change your seat. Your ticket still has its old seat. Please try again.");
      await query.refetch();
      setSaving(false);
    }
  };

  return page(
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold">Change your seat</h1>
        <p className="text-muted-foreground">{data.eventTitle} · {data.ticketType.name}</p>
        <p className="mt-2 text-sm text-muted-foreground">Pick any free seat of your ticket type. It costs nothing, and your QR code stays the same.{data.closesAt ? ` You can change seats until ${formatDateTime(data.closesAt)}.` : ""}</p>
      </div>

      {data.tickets.length > 1 && (
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">Which tickets do you want to move?</legend>
          {[[false, `Only this one (${nameOf(data.tickets.find((ticket) => ticket.id === ticketId)?.seatId ?? null)})`], [true, `${data.tickets.length === 2 ? "Both" : `All ${data.tickets.length}`} tickets of this booking`]].map(([value, label]) => (
            <label key={String(value)} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm md:min-h-9">
              <input type="radio" name="which-tickets" className="h-4 w-4 accent-primary" checked={all === value} onChange={() => { setAll(value as boolean); setPicked(null); setLost(null); setProblem(""); }} />{label}
            </label>
          ))}
        </fieldset>
      )}

      <SeatPicker
        key={String(all)} eventId={data.eventId} selected={chosen} single={tickets.length === 1} lost={lost} returnTo="" onChange={choose}
        hall={{ data: { seats, layout: { ...DEFAULT_SEAT_LAYOUT, ...data.layout } }, isLoading: false, isError: false, refetch: query.refetch }}
        tickets={[{ ...data.ticketType, price: 0, currency: "INR", soldOut: false, max: tickets.length, onSale: true }]}
      />

      <section aria-label="Your change" className="sticky bottom-0 z-20 space-y-3 rounded-t-xl border bg-background p-4 shadow-lg">
        <div aria-live="polite">
          {changes.length > 0
            ? <ul className="space-y-1 text-sm">{changes.map((move) => <li key={move.ticketId} className="flex flex-wrap items-center gap-2"><span className="text-muted-foreground">{nameOf(tickets.find((ticket) => ticket.id === move.ticketId)?.seatId ?? null)}</span><ArrowRight className="h-4 w-4" aria-hidden="true" /><span className="sr-only">changes to</span><span className="font-semibold">{nameOf(move.seatId)}</span></li>)}</ul>
            : <p className="text-sm text-muted-foreground">{moves ? `You have ${describeChoice(seats, chosen)} now. Tap a free seat to move.` : `Choose ${tickets.length - chosen.length} more seat${tickets.length - chosen.length === 1 ? "" : "s"}, one for each ticket.`}</p>}
        </div>
        {problem && <p role="alert" className="text-sm font-medium text-destructive">{problem}</p>}
        <Button size="lg" className="w-full" disabled={changes.length === 0 || saving} onClick={() => void confirm()}>{saving ? "Changing..." : changes.length > 1 ? `Change ${changes.length} seats` : "Change my seat"}</Button>
      </section>
    </div>,
  );
}
