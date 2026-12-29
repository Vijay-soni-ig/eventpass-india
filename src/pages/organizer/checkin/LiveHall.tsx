import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Loader2, QrCode, WifiOff } from "lucide-react";
import { toast } from "sonner";
import SeatCanvas from "@/components/events/SeatCanvas";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { WorkingEventSelect } from "@/components/organizer/WorkingEventSelect";
import { useWorkingEvent } from "@/hooks/organizer/useWorkingEvent";
import { HALL_POLL_MS, useLetIn, useLiveHall, useLiveHallSeat, useLiveHallState, type LiveHall as Hall } from "@/hooks/organizer/useLiveHall";
import { useEventCheckInZones } from "@/hooks/organizer/useUniversalCheckIn";
import { ApiError } from "@/lib/apiClient";
import { seatsNamed } from "@/lib/counterSale";
import { formatDateTime } from "@/lib/dateFormat";
import { HALL_WORDS, hallSections, hallTotal, lettersBySeat, type HallLetter, type LiveHallState } from "@/lib/liveHall";
import { DEFAULT_SEAT_LAYOUT, placeSeats, seatAriaLabel, shortSeat, type PlacedSeat } from "@/lib/seatMap";

const clock = (at: string | number) => new Date(at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", second: "2-digit" });

const SEAT_LOOK: Record<HallLetter, { seat: string; text: string }> = {
  i: { seat: "fill-success-ink stroke-success-ink", text: "fill-background" },
  s: { seat: "fill-background stroke-foreground", text: "fill-foreground" },
  e: { seat: "fill-muted-foreground/10 stroke-muted-foreground/40", text: "fill-muted-foreground" },
  x: { seat: "fill-muted-foreground/10 stroke-transparent", text: "fill-muted-foreground" },
};

/** The hall on show day: seats fill up as people are scanned in at any entrance. */
export default function OrganizerLiveHall() {
  const working = useWorkingEvent("CHECK_IN");
  const { eventId } = working;
  const hall = useLiveHall(eventId);
  const state = useLiveHallState(eventId, true);
  const problem = hall.error ?? (state.data ? null : state.error);

  // The organizer changed the seats while this page was open.
  const { refetch } = hall;
  const outdated = Boolean(hall.data && state.data && hall.data.version !== state.data.version);
  useEffect(() => { if (outdated) void refetch(); }, [outdated, refetch, state.data?.version]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Live hall" description="Watch the hall fill up while tickets are scanned at the doors."
        actions={<Button asChild variant="outline"><Link to={`/organizer/checkin${eventId ? `?eventId=${eventId}` : ""}`}><QrCode className="mr-2 h-4 w-4" aria-hidden="true" />Scan tickets</Link></Button>}
      />
      <WorkingEventSelect working={working} title={hall.data?.event.title} none="None of your published events has check-in switched on. Switch it on in an event's settings." />
      {!eventId ? null : problem ? (
        problem instanceof ApiError && problem.status === 409
          ? <ErrorState title="Check-in is off for this event" description="Switch on Check-in in the event's settings to see the hall fill up." action={<Button asChild><Link to={`/organizer/events/${eventId}/edit`}>Open event settings</Link></Button>} />
          : <ErrorState title="Couldn't open this hall" description={problem instanceof ApiError && problem.status < 500 ? problem.message : "Check your internet connection and try again."} onRetry={() => { void hall.refetch(); void state.refetch(); }} />
      ) : !hall.data || !state.data || outdated ? <LoadingState label="Loading the hall..." /> : (
        <HallNow key={eventId} hall={hall.data} state={state.data} failing={state.isError || state.failureCount > 0} seenAt={state.dataUpdatedAt} />
      )}
    </div>
  );
}

/** True once the last answer is too old to be trusted; looked at every second, because nothing else changes then. */
function useStale(seenAt: number, failing: boolean): boolean {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const age = now - seenAt;
  return age > HALL_POLL_MS * 3 || (failing && age > HALL_POLL_MS + 1000);
}

function HallNow({ hall, state, failing, seenAt }: { hall: Hall; state: LiveHallState; failing: boolean; seenAt: number }) {
  const eventId = hall.event.id;
  const [open, setOpen] = useState<PlacedSeat | null>(null);
  const [typed, setTyped] = useState("");
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const stale = useStale(seenAt, failing);

  const layout = useMemo(() => ({ ...DEFAULT_SEAT_LAYOUT, ...hall.layout }), [hall.layout]);
  const placed = useMemo(() => placeSeats(hall.seats.map((seat) => ({ ...seat, state: "taken" as const })), layout), [hall.seats, layout]);
  const { states } = state;
  const letters = useMemo(() => lettersBySeat(hall.seats, states), [hall.seats, states]);
  const letterOf = useCallback((seat: { id: string }) => letters.get(seat.id) ?? "e", [letters]);
  const seatClass = useCallback((seat: PlacedSeat) => `${SEAT_LOOK[letterOf(seat)].seat}${letterOf(seat) === "s" ? " hover:stroke-primary" : ""}`, [letterOf]);
  const textClass = useCallback((seat: PlacedSeat) => SEAT_LOOK[letterOf(seat)].text, [letterOf]);
  const seatLabel = useCallback((seat: PlacedSeat) => seatAriaLabel(seat, false).replace(/[^,]*$/, ` ${HALL_WORDS[letterOf(seat)]}`), [letterOf]);
  const seatMark = useCallback((seat: PlacedSeat) => (letterOf(seat) === "i" ? "✓" : letterOf(seat) === "x" ? "×" : null), [letterOf]);
  const nobody = useCallback((seat: PlacedSeat) => letterOf(seat) === "e" || letterOf(seat) === "x", [letterOf]);

  const total = hallTotal(state.types);
  const names = new Map(hall.ticketTypes.map((type) => [type.id, type.name]));
  const sections = useMemo(() => hallSections(hall.seats, letters, state.types, (id) => hall.ticketTypes.find((type) => type.id === id)?.name ?? "Tickets"), [hall, letters, state.types]);
  const types = state.types.map((type) => ({ name: names.get(type.id) ?? "Tickets", tickets: type.tickets, arrived: type.arrived })).sort((a, b) => a.name.localeCompare(b.name));
  const legend = (Object.keys(SEAT_LOOK) as HallLetter[]).filter((letter) => states.includes(letter));

  const find = (event: FormEvent) => {
    event.preventDefault();
    const found = seatsNamed(placed, typed) as PlacedSeat[];
    const held = found.filter((seat) => !nobody(seat));
    if (found.length === 0) setNotice(typed.trim() ? `There is no seat called ${typed.trim()}.` : "Type a seat, for example B12.");
    else if (held.length > 1) setNotice(`More than one seat has this name. Type ${held.slice(0, 3).map(shortSeat).join(" or ")}.`);
    else if (held.length === 0) setNotice(`${shortSeat(found[0])} is ${HALL_WORDS[letterOf(found[0])]}.`);
    else { setNotice(""); setOpen(held[0]); return; }
    input.current?.focus();
  };

  return (
    <div className="space-y-5">
      <section aria-label="Arrivals" className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <p><span className="text-3xl font-semibold tabular-nums">{total.arrived}</span> <span className="text-muted-foreground">of {total.tickets} {state.today ? "here today" : "arrived"}</span></p>
          <p className="text-sm text-muted-foreground"><span className="font-semibold tabular-nums text-foreground">{total.waiting}</span> not here yet · <span className="font-semibold tabular-nums text-foreground">{total.percent}%</span></p>
        </div>
        <Progress value={total.percent} aria-label="Share of ticket holders who have arrived" className="h-3" />
        {stale
          ? <p role="alert" className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"><WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />No connection. This is the hall as it was at {clock(seenAt)}.</p>
          : <p className="text-xs text-muted-foreground">Updated {clock(seenAt)}, and every {HALL_POLL_MS / 1000} seconds.{state.today ? " Only people who came in today count." : ""}</p>}
      </section>

      {placed.length === 0 ? <p className="rounded-xl border bg-card p-4 text-sm">This event has no seat map, so only the numbers are shown.</p> : (
        <section aria-label="Hall" className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <form onSubmit={find} className="space-y-1.5">
              <label htmlFor="hall-seat" className="text-sm font-medium">Who has a seat?</label>
              <div className="flex gap-2">
                <Input ref={input} id="hall-seat" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="B12" autoComplete="off" autoCapitalize="characters" className="h-11 w-28 md:h-9" />
                <Button type="submit" size="sm" variant="outline" className="h-11 md:h-9">Find seat</Button>
              </div>
            </form>
            <ul aria-label="What the seats mean" className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
              {legend.map((letter) => (
                <li key={letter} className="flex items-center gap-1.5">
                  <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><rect x="1" y="1" width="16" height="16" rx="4" strokeWidth="1.5" className={SEAT_LOOK[letter].seat} />{(letter === "i" || letter === "x") && <text x="9" y="9" textAnchor="middle" dominantBaseline="central" fontSize="11" fontWeight="600" className={SEAT_LOOK[letter].text}>{letter === "i" ? "✓" : "×"}</text>}</svg>
                  {HALL_WORDS[letter][0].toUpperCase() + HALL_WORDS[letter].slice(1)}
                </li>
              ))}
            </ul>
          </div>
          <p role="status" className={notice ? "rounded-md bg-muted px-3 py-2 text-sm" : "sr-only"}>{notice}</p>
          <SeatCanvas
            seats={placed} layout={layout} ariaLabel="Live hall map. Use the arrow keys to go between sold seats, and Enter to see who has one."
            seatClass={seatClass} textClass={textClass} seatLabel={seatLabel} seatMark={seatMark} isDisabled={nobody} onSeatClick={setOpen} heightClass="h-[26rem] md:h-[36rem]"
          />
        </section>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        {sections.length > 0 && placed.length > 0 && <Counts title="By section" rows={sections} />}
        {types.length > 0 && <Counts title="By ticket" rows={types} />}
      </div>

      <SeatDialog eventId={eventId} hall={hall} seat={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function Counts({ title, rows }: { title: string; rows: Array<{ name: string; tickets: number; arrived: number }> }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <table className="w-full text-sm">
        <caption className="border-b p-3 text-left font-semibold">{title}</caption>
        <thead className="text-left text-xs text-muted-foreground"><tr><th scope="col" className="p-3 pb-1 font-medium">Name</th><th scope="col" className="p-3 pb-1 text-right font-medium">Arrived</th><th scope="col" className="p-3 pb-1 text-right font-medium">Not here yet</th></tr></thead>
        <tbody className="divide-y">
          {rows.map((row) => <tr key={row.name}><th scope="row" className="p-3 text-left font-medium">{row.name}</th><td className="p-3 text-right tabular-nums">{row.arrived} of {row.tickets}</td><td className="p-3 text-right tabular-nums">{row.tickets - row.arrived}</td></tr>)}
        </tbody>
      </table>
    </div>
  );
}

/** Who has the seat, and letting them in without a QR code. */
function SeatDialog({ eventId, hall, seat, onClose }: { eventId: string; hall: Hall; seat: PlacedSeat | null; onClose: () => void }) {
  const holder = useLiveHallSeat(eventId, seat?.id ?? null);
  const letIn = useLetIn(eventId, hall.seats);
  const { data: zones = [] } = useEventCheckInZones(eventId);
  const zoneKey = `etx-checkin-zone:${eventId}`;
  const [chosen, setChosen] = useState(() => { try { return localStorage.getItem(zoneKey) ?? ""; } catch { return ""; } });
  const zone = zones.includes(chosen) ? chosen : zones[0];
  const ticket = holder.data?.ticket;

  const admit = async () => {
    if (!ticket || !seat) return;
    try {
      await letIn.mutateAsync({ ticketId: ticket.id, seatId: seat.id, zone });
      toast.success(`${ticket.attendeeName} is checked in.`);
      onClose();
    } catch (error) { toast.error(error instanceof ApiError ? error.message : "Couldn't check this person in. Please try again."); }
  };

  return (
    <Dialog open={seat !== null} onOpenChange={(isOpen) => { if (!isOpen) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{seat ? `${seat.section}, row ${seat.row}, seat ${seat.number}` : "Seat"}</DialogTitle>
          <DialogDescription>Who has this seat.</DialogDescription>
        </DialogHeader>
        {holder.isLoading ? <LoadingState /> : holder.isError ? <ErrorState title="Couldn't load this seat" onRetry={() => void holder.refetch()} /> : !ticket ? <p className="text-sm">Nobody has this seat any more.</p> : (
          <div className="space-y-4">
            <div className="space-y-1 text-sm">
              <p className="text-base font-semibold">{ticket.attendeeName}</p>
              <p className="text-muted-foreground">{ticket.typeName} · <span className="font-mono">{ticket.code}</span></p>
              {ticket.attendeePhone && <p><a href={`tel:${ticket.attendeePhone}`} className="text-primary underline underline-offset-2">{ticket.attendeePhone}</a></p>}
              <p className="pt-1"><StatusBadge status={ticket.arrived ? "checked_in" : "pending"} label={ticket.arrived ? "Arrived" : "Not here yet"} /></p>
              {ticket.lastScanAt && <p className="text-xs text-muted-foreground">Last scanned {formatDateTime(ticket.lastScanAt)}{ticket.lastZone ? ` at ${ticket.lastZone}` : ""}.</p>}
            </div>
            {!ticket.arrived && (
              <>
                {zones.length > 0 && (
                  <div className="grid gap-1.5">
                    <label htmlFor="hall-zone" className="text-sm font-medium">Entrance</label>
                    <Select value={zone} onValueChange={(value) => { setChosen(value); try { localStorage.setItem(zoneKey, value); } catch { /* storage unavailable */ } }}>
                      <SelectTrigger id="hall-zone"><SelectValue /></SelectTrigger>
                      <SelectContent>{zones.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                )}
                <Button className="w-full" onClick={() => void admit()} disabled={letIn.isPending}>{letIn.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}Check in {ticket.attendeeName}</Button>
              </>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
