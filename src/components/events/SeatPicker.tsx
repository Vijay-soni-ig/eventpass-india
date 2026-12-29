import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { Accessibility, Eye, EyeOff, List, Map as MapIcon, TriangleAlert, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usePublicSeats } from "@/hooks/usePublicSeats";
import { bestSeats, chooseSeat, describeChoice, groupSeats, placeSeats, seatAriaLabel, shortSeat, type MapSeat, type PlacedSeat, type SeatLayout } from "@/lib/seatMap";
import { seatTiers } from "@/lib/seatTiers";
import { ticketPrice } from "@/lib/eventTicketBasket";
import SeatCanvas from "@/components/events/SeatCanvas";
import SeatPrices, { type SeatedTicket } from "@/components/events/SeatPrices";
import { LoadBoundary } from "@/components/LoadBoundary";

const SeatViewDialog = lazy(() => import("@/components/events/SeatViewDialog"));

const MAX_QUICK_COUNT = 10;

/** A ticket type sold by seat, with what this buyer may take of it. */
export interface PickableTicket extends SeatedTicket {
  /** The most seats of it one order can hold. */
  max: number;
  /** False while the organizer can't be paid for it. */
  onSale: boolean;
}

/**
 * The whole hall in one map, every price in its own colour. The visitor says how many seats, or taps them one by one, in
 * any section, and can look at the stage from a seat before taking it. The server decides who gets a seat; the map shows
 * what is free right now.
 */
export default function SeatPicker({ eventId, tickets, selected, single = false, lost, returnTo, onChange, group, hall, friends }: {
  eventId: string;
  tickets: PickableTicket[];
  /** The chosen seats, in the order they were chosen. */
  selected: string[];
  /** The buyer gets one ticket only. */
  single?: boolean;
  /** Seats that another buyer took after this one had chosen them, in words. */
  lost?: { text: string; count: number; seats: MapSeat[] } | null;
  returnTo: string;
  onChange: (seatIds: string[]) => void;
  /** The link of a booking with friends; the seats kept for it can be chosen. */
  group?: string;
  /** Set when tickets that are paid already get another seat: their own view of the hall, and no word about prices. */
  hall?: { data?: { seats: MapSeat[]; layout: SeatLayout }; isLoading: boolean; isError: boolean; refetch: () => unknown };
  /** Keeps the chosen seats for friends who each pay for their own. */
  friends?: { onStart: () => void; busy: boolean; note?: string };
}) {
  const publicSeats = usePublicSeats(hall ? undefined : eventId, group);
  const { data, isLoading, isError, refetch } = hall ?? publicSeats;
  const [mode, setMode] = useState<"map" | "list">("map");
  const [tap, setTap] = useState<"choose" | "look">("choose");
  // Someone who changes seats has as many tickets as seats, so a tap moves them all.
  const [want, setWant] = useState<number | null>(hall ? selected.length || null : null);
  const [only, setOnly] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [viewing, setViewing] = useState<string[] | null>(null);
  const chosenList = useRef<HTMLDivElement>(null);

  const seats = useMemo(() => data?.seats ?? [], [data?.seats]);
  const placed = useMemo(() => placeSeats(seats, data?.layout), [seats, data?.layout]);
  const tiers = useMemo(() => seatTiers(tickets), [tickets]);
  const byId = useMemo(() => new Map(tickets.map((ticket) => [ticket.id, ticket])), [tickets]);
  const chosen = useMemo(() => new Set(selected), [selected]);
  const free = useMemo(() => {
    const counts = new Map<string, number>();
    for (const seat of seats) if (seat.state === "available") counts.set(seat.ticketTypeId, (counts.get(seat.ticketTypeId) ?? 0) + 1);
    return counts;
  }, [seats]);

  if (isLoading) return <p role="status" className="rounded-xl border p-4 text-sm text-muted-foreground">Loading the seat map...</p>;
  if (isError && !data) return <p role="alert" className="rounded-xl border p-4 text-sm text-destructive">We couldn't load the seats. <button type="button" className="underline" onClick={() => void refetch()}>Try again</button></p>;
  if (seats.length === 0) return <p className="rounded-xl border p-4 text-sm text-muted-foreground">No seats are on sale right now.</p>;

  const buyable = (typeId: string) => { const ticket = byId.get(typeId); return !!ticket && ticket.onSale && !ticket.soldOut && ticket.max > 0; };
  /** Seats the visitor is looking at: of any price, or only of the one they pressed. */
  const shown = (seat: MapSeat) => buyable(seat.ticketTypeId) && (only === null || only === seat.ticketTypeId);
  const priceOf = (typeId: string) => { const ticket = byId.get(typeId); return ticket && !hall ? ticketPrice(Number(ticket.price), ticket.currency) : ""; };
  const priceNames = tickets.length > 1;
  const inView = seats.filter(shown);
  const available = inView.filter((seat) => seat.state === "available").length;
  const largest = Math.max(0, ...tickets.filter((ticket) => buyable(ticket.id) && (only === null || only === ticket.id)).map((ticket) => ticket.max));
  const limited = seats.filter((seat) => seat.limitedView && chosen.has(seat.id)).map((seat) => seat.id);
  const mine = selected.flatMap((id) => placed.find((seat) => seat.id === id) ?? []);
  const canView = data!.layout.seatViewEnabled;
  const looking = tap === "look" && canView && mode === "map";

  const select = (ids: string[], text = "") => { setNotice(text); onChange(ids); };

  // "How many seats?" first, like a cinema: the best free seats side by side are picked, and the visitor can still change them on the map.
  const chooseCount = (count: number, around: MapSeat[] = mine) => {
    setWant(count);
    const ids = bestSeats(inView.filter((seat) => (byId.get(seat.ticketTypeId)?.max ?? 0) >= count), count, data!.layout, around);
    if (ids.length === 0) return select([], `No ${count} seat${count === 1 ? " is" : "s side by side are"} free${only ? ` in ${byId.get(only)?.name}` : ""}. Pick seats on the map instead.`);
    const first = seats.find((seat) => seat.id === ids[0])!;
    const numbers = seats.filter((seat) => ids.includes(seat.id)).map((seat) => seat.number);
    select(ids, `We picked ${first.section}, row ${first.row}, seat${count === 1 ? "" : "s"} ${numbers.length > 1 ? `${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}` : numbers[0]}${priceNames ? ` (${byId.get(first.ticketTypeId)?.name}, ${priceOf(first.ticketTypeId)} each)` : ""}. Tap another seat to move.`);
  };

  const choose = (seatId: string) => {
    const result = chooseSeat(seats, selected, seatId, { want, single, maxOf: (id) => byId.get(id)?.max ?? 0, typeName: (id) => byId.get(id)?.name ?? "" });
    if (result.selected === selected) setNotice(result.notice);
    else select(result.selected, result.notice);
  };

  const takeOff = (seat: MapSeat) => {
    choose(seat.id);
    // The pressed button is gone; keep the place in the page.
    chosenList.current?.focus();
  };

  const seatClass = (seat: PlacedSeat) => {
    if (chosen.has(seat.id)) return "fill-primary stroke-primary";
    if (seat.state !== "available" || !shown(seat)) return seat.state === "blocked" ? "fill-muted-foreground/10 stroke-transparent" : "fill-muted-foreground/25 stroke-transparent";
    return `${tiers.get(seat.ticketTypeId)?.seat} hover:stroke-foreground`;
  };
  const textClass = (seat: PlacedSeat) => (chosen.has(seat.id) ? "fill-primary-foreground" : seat.state === "available" && shown(seat) ? "fill-foreground" : "fill-muted-foreground");
  const label = (seat: MapSeat) => `${seatAriaLabel(seat, chosen.has(seat.id))}${byId.has(seat.ticketTypeId) ? `${priceNames ? `, ${byId.get(seat.ticketTypeId)!.name}` : ""}${hall ? "" : `, ${priceOf(seat.ticketTypeId)}`}` : ""}`;
  const listed = tickets.filter((ticket) => buyable(ticket.id) && (only === null || only === ticket.id));

  return (
    <section aria-label="Choose your seats" className={`space-y-4 rounded-xl border p-4 ${selected.length > 0 ? "border-primary ring-2 ring-primary/20" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <h2 className="font-semibold">Choose your {hall ? "new " : ""}seat{largest === 1 ? "" : "s"}</h2>
          <p className="text-sm text-muted-foreground">{hall ? "" : single ? "Your registration comes with one ticket. " : largest > 0 && !priceNames ? `Up to ${largest} in one order. ` : ""}{selected.length} chosen, {available} free.</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => setMode(mode === "map" ? "list" : "map")}>
          {mode === "map" ? <><List className="mr-2 h-4 w-4" aria-hidden="true" />Use a simple list</> : <><MapIcon className="mr-2 h-4 w-4" aria-hidden="true" />Show the hall map</>}
        </Button>
      </div>

      {!hall && <SeatPrices tickets={tickets} tiers={tiers} free={free} onSale={(ticket) => byId.get(ticket.id)?.onSale ?? false} only={only} onOnly={setOnly} returnTo={returnTo} />}

      {!hall && !single && largest > 1 && (
        <div role="group" aria-label="How many seats?" className="space-y-1.5">
          <p className="text-sm font-medium">How many seats?</p>
          <div className="grid grid-cols-6 gap-1.5 sm:flex sm:flex-wrap">
            {Array.from({ length: Math.min(largest, MAX_QUICK_COUNT) }, (_, index) => index + 1).map((count) => (
              <Button key={count} type="button" size="sm" variant={want === count ? "default" : "outline"} aria-pressed={want === count} aria-label={`${count} seat${count === 1 ? "" : "s"}`} onClick={() => chooseCount(count)} className="h-11 min-w-0 px-3 sm:min-w-11 md:h-9 md:min-w-9">
                {count}
              </Button>
            ))}
          </div>
        </div>
      )}

      {lost && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <p className="flex items-start gap-2 font-medium"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning-ink" aria-hidden="true" />{lost.text}</p>
          {!single && lost.count <= largest && <Button type="button" size="sm" variant="outline" onClick={() => chooseCount(lost.count, lost.seats)}>{lost.count === 1 ? "Find me another seat" : `Find ${lost.count} seats together`}</Button>}
        </div>
      )}

      {selected.length > 0 && (
        <div ref={chosenList} tabIndex={-1} role="group" aria-label="Seats you chose" className="space-y-2 focus:outline-none">
          <ul className="flex flex-wrap gap-2">
            {mine.map((seat) => (
              <li key={seat.id} className="flex items-center rounded-full border border-primary/40 bg-primary/5 pl-3 text-sm">
                <span>{shortSeat(seat)}{priceNames && new Set(mine.map((one) => one.ticketTypeId)).size > 1 && <span className="text-muted-foreground"> · {priceOf(seat.ticketTypeId)}</span>}</span>
                <button type="button" aria-label={`Take off ${seat.section}, row ${seat.row}, seat ${seat.number}`} onClick={() => takeOff(seat)} className="flex h-11 w-10 items-center justify-center rounded-full hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-9 md:w-9"><X className="h-4 w-4" aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            {canView && <Button type="button" variant="outline" size="sm" onClick={() => setViewing(selected)}><Eye className="mr-2 h-4 w-4" aria-hidden="true" />See the view from {selected.length === 1 ? "this seat" : "these seats"}</Button>}
            {!hall && <Button type="button" size="sm" variant="ghost" onClick={() => { select([]); setWant(null); }}>Clear my seats</Button>}
          </div>
          {friends && selected.length > 1 && data!.layout.friendBookingAllowed && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
              <p className="min-w-0 flex-1 basis-56"><span className="font-medium">Going with friends?</span> We keep these seats together and give you a link. Everyone pays for their own seat.{friends.note ? ` ${friends.note}` : ""}</p>
              <Button type="button" size="sm" variant="outline" disabled={friends.busy} onClick={friends.onStart}><Users className="mr-2 h-4 w-4" aria-hidden="true" />{friends.busy ? "Keeping the seats..." : "Book with friends"}</Button>
            </div>
          )}
        </div>
      )}
      {limited.length > 0 && <p role="status" className="flex items-start gap-2 text-sm font-medium text-warning-ink"><EyeOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />Limited view of the stage from {describeChoice(seats, limited)}. Choose another seat if that matters to you.</p>}
      <p role="status" className="text-sm text-muted-foreground empty:hidden">{notice}</p>

      {viewing && (
        <LoadBoundary fallback={<p role="alert" className="text-sm text-destructive">The view couldn't be loaded. Check your connection and reload the page.</p>}>
          <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading the view...</p>}>
            <SeatViewDialog
              seats={placed} layout={data!.layout} seatIds={viewing} onClose={() => setViewing(null)}
              choice={viewing.length === 1 && !chosen.has(viewing[0]) ? {
                label: (seat) => (seat.state === "available" && buyable(seat.ticketTypeId) ? `Choose this seat${hall ? "" : `, ${priceOf(seat.ticketTypeId)}`}` : null),
                onChoose: (seat) => { choose(seat.id); setViewing(null); },
              } : undefined}
            />
          </Suspense>
        </LoadBoundary>
      )}

      {mode === "map" ? (
        <div className="space-y-2">
          {canView && (
            <ToggleGroup type="single" variant="outline" size="sm" className="justify-start" aria-label="What a tap on a seat does" value={tap} onValueChange={(value) => { if (value) setTap(value as "choose" | "look"); }}>
              <ToggleGroupItem value="choose" className="min-h-11 md:min-h-0">Choose seats</ToggleGroupItem>
              <ToggleGroupItem value="look" className="min-h-11 md:min-h-0"><Eye className="mr-2 h-4 w-4" aria-hidden="true" />Look at the view</ToggleGroupItem>
            </ToggleGroup>
          )}
          <SeatCanvas
            seats={placed}
            layout={data!.layout}
            ariaLabel={`Hall map. ${looking ? "Press a seat to see the stage from it" : "Choose your seats"}. The arrow keys go from seat to seat.`}
            seatClass={seatClass}
            textClass={textClass}
            seatLabel={label}
            sectionNote={hall ? undefined : (section) => priceOf(section.ticketTypeId)}
            isDisabled={(seat) => !looking && !chosen.has(seat.id) && (seat.state !== "available" || !shown(seat))}
            isPressed={(seat) => chosen.has(seat.id)}
            onSeatClick={(seat) => (looking ? setViewing([seat.id]) : choose(seat.id))}
          />
        </div>
      ) : (
        listed.flatMap((ticket) => groupSeats(seats.filter((seat) => seat.ticketTypeId === ticket.id)).map((section) => (
          <div key={`${ticket.id} ${section.section}`} role="group" aria-label={priceNames ? `${section.section}, ${ticket.name}` : section.section} className="space-y-2">
            <h3 className="text-sm font-semibold">{section.section}{priceNames ? ` · ${ticket.name}` : ""}{hall ? "" : `, ${priceOf(ticket.id)}`}</h3>
            <div className="overflow-x-auto pb-2 pt-1">
              <div className="inline-grid gap-1.5">
                {section.rows.map((row) => (
                  <div key={row.row} className="flex items-center gap-1.5">
                    <span className="w-8 shrink-0 text-xs font-medium text-muted-foreground" aria-hidden="true">{row.row}</span>
                    {row.seats.map((seat) => {
                      const isChosen = chosen.has(seat.id);
                      const look = isChosen ? "border-primary bg-primary text-primary-foreground" : seat.state === "available" ? `border-2 ${tiers.get(ticket.id)?.dot} hover:border-foreground` : "cursor-not-allowed border-transparent bg-muted-foreground/15 text-muted-foreground line-through";
                      return (
                        <button
                          key={seat.id}
                          type="button"
                          aria-label={label(seat)}
                          aria-pressed={isChosen}
                          disabled={seat.state !== "available" && !isChosen}
                          onClick={() => choose(seat.id)}
                          className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-md border text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:h-10 md:w-10 ${look}`}
                        >
                          {seat.number}
                          {seat.accessible && <Accessibility className="absolute -right-1 -top-1 h-3.5 w-3.5 rounded-full bg-background text-primary" aria-hidden="true" />}
                          {seat.limitedView && <EyeOff className="absolute -bottom-1 -right-1 h-3.5 w-3.5 rounded-full bg-background text-warning-ink" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )))
      )}

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Signs on the map">
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-primary" aria-hidden="true" />Your choice</li>
        {hall && <li className="flex items-center gap-1.5"><span className={`h-3 w-3 rounded border ${tiers.get(tickets[0]?.id)?.dot ?? ""}`} aria-hidden="true" />Free</li>}
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-muted-foreground/25" aria-hidden="true" />Taken{hall ? " or another ticket type" : only ? " or another price" : ""}</li>
        {seats.some((seat) => seat.accessible) && <li className="flex items-center gap-1.5">{mode === "map" ? <span className="h-3 w-3 rounded-full bg-info" aria-hidden="true" /> : <Accessibility className="h-3.5 w-3.5" aria-hidden="true" />}Wheelchair accessible</li>}
        {seats.some((seat) => seat.limitedView) && <li className="flex items-center gap-1.5">{mode === "map" ? <span className="h-3 w-3 rounded-full bg-warning" aria-hidden="true" /> : <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />}Limited view of the stage</li>}
        {mode === "map" && seats.some((seat) => seat.companionOf) && <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-success" aria-hidden="true" />Companion seat, sold with the wheelchair seat beside it</li>}
      </ul>
    </section>
  );
}
