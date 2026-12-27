import { memo, useCallback, useMemo, useRef, useState } from "react";
import SeatCanvas from "@/components/events/SeatCanvas";
import SeatPrices from "@/components/events/SeatPrices";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_COUNTER_TICKETS, seatsNamed, tapCounterSeat, type CounterTicketType } from "@/lib/counterSale";
import { formatMoney } from "@/lib/money";
import { bestSeats, placeSeats, seatAriaLabel, shortSeat, type MapSeat, type PlacedSeat, type SeatLayout } from "@/lib/seatMap";
import { seatTiers } from "@/lib/seatTiers";

/** The hall at the counter: tap a seat, type its name, or ask for a few side by side. Typing a buyer's name next to it must not draw thousands of seats again. */
export default memo(function SaleSeats({ types, seats, layout, selected, onChange }: {
  types: CounterTicketType[];
  seats: MapSeat[];
  layout: SeatLayout;
  selected: string[];
  onChange: (selected: string[]) => void;
}) {
  const [only, setOnly] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const placed = useMemo(() => placeSeats(seats, layout), [seats, layout]);
  const tiers = useMemo(() => seatTiers(types), [types]);
  const chosen = useMemo(() => new Set(selected), [selected]);
  const free = useMemo(() => {
    const counts = new Map<string, number>();
    for (const seat of seats) if (seat.state === "available") counts.set(seat.ticketTypeId, (counts.get(seat.ticketTypeId) ?? 0) + 1);
    return counts;
  }, [seats]);
  const offSale = seats.filter((seat) => seat.state === "blocked").length;
  const typeOf = useMemo(() => new Map(types.map((type) => [type.id, type])), [types]);
  const sold = useCallback((seat: MapSeat) => seat.state === "taken" && !chosen.has(seat.id), [chosen]);
  const isChosen = useCallback((seat: MapSeat) => chosen.has(seat.id), [chosen]);
  const shown = useCallback((seat: MapSeat) => only === null || seat.ticketTypeId === only, [only]);

  const tap = (seatId: string) => {
    const result = tapCounterSeat(seats, selected, seatId);
    setNotice(result.notice);
    onChange(result.selected);
  };

  const addTyped = () => {
    const found = seatsNamed(seats, typed);
    const open = found.filter((seat) => seat.state !== "taken");
    if (found.length === 0) setNotice(typed.trim() ? `There is no seat called ${typed.trim()}.` : "Type a seat, for example B12.");
    else if (open.length === 0) setNotice(`${found.map(shortSeat).join(" and ")} ${found.length === 1 ? "is" : "are"} already sold.`);
    else if (open.length > 1) setNotice(`More than one seat has this name. Type ${open.slice(0, 3).map(shortSeat).join(" or ")}.`);
    else if (chosen.has(open[0].id)) setNotice(`${shortSeat(open[0])} is already chosen.`);
    else {
      const result = tapCounterSeat(seats, selected, open[0].id);
      onChange(result.selected);
      setNotice(result.notice || `${shortSeat(open[0])} added.`);
      if (!result.notice) setTyped("");
    }
    input.current?.focus();
  };

  const together = (count: number) => {
    const ids = bestSeats(seats.filter(shown), count, layout);
    onChange(ids);
    setNotice(ids.length === 0 ? `There aren't ${count} free seats side by side. Choose them on the map.` : `Chosen: ${seats.filter((seat) => ids.includes(seat.id)).map(shortSeat).join(", ")}. Tap a seat to take it off or add another.`);
  };

  const seatClass = useCallback((seat: PlacedSeat) => {
    if (chosen.has(seat.id)) return "fill-primary stroke-primary";
    if (sold(seat) || !shown(seat)) return "fill-muted-foreground/25 stroke-transparent";
    // Off sale for buyers online, but the organizer's own to give.
    if (seat.state === "blocked") return "fill-background stroke-muted-foreground [stroke-dasharray:3_3] hover:stroke-foreground";
    return `${tiers.get(seat.ticketTypeId)?.seat} hover:stroke-foreground`;
  }, [chosen, shown, sold, tiers]);
  const textClass = useCallback((seat: PlacedSeat) => (chosen.has(seat.id) ? "fill-primary-foreground" : sold(seat) || !shown(seat) ? "fill-muted-foreground" : "fill-foreground"), [chosen, shown, sold]);
  const label = useCallback((seat: PlacedSeat) => {
    const type = typeOf.get(seat.ticketTypeId);
    return `${seatAriaLabel(seat, chosen.has(seat.id)).replace(/, not on sale$/, ", kept off sale online")}${type ? `, ${type.name}, ${type.price > 0 ? formatMoney(type.price, { currency: type.currency }) : "free"}` : ""}`;
  }, [chosen, typeOf]);
  const seated = types.filter((type) => type.seated);

  return (
    <div className="space-y-3">
      <SeatPrices tickets={seated.map((type) => ({ ...type, lowStock: false, soldOut: type.remaining === 0 }))} tiers={tiers} free={free} onSale={() => true} only={only} onOnly={setOnly} />
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div role="group" aria-label="Seats side by side" className="space-y-1.5">
          <p className="text-sm font-medium">Seats side by side</p>
          <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5, 6].map((count) => (
              <Button key={count} type="button" size="sm" variant="outline" aria-label={`Choose ${count} seat${count === 1 ? "" : "s side by side"}`} onClick={() => together(count)} className="h-11 min-w-11 px-3 md:h-9 md:min-w-9">{count}</Button>
            ))}
          </div>
        </div>
        {/* No form of its own: it sits inside the form of the sale, and Enter here must never sell. */}
        <div className="space-y-1.5">
          <label htmlFor="counter-seat" className="text-sm font-medium">Seat by name</label>
          <div className="flex gap-2">
            <Input ref={input} id="counter-seat" value={typed} onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addTyped(); } }} placeholder="B12" autoComplete="off" autoCapitalize="characters" className="h-11 w-28 md:h-9" />
            <Button type="button" size="sm" variant="outline" onClick={addTyped} className="h-11 md:h-9">Add seat</Button>
          </div>
        </div>
      </div>
      <p role="status" className={notice ? "rounded-md bg-muted px-3 py-2 text-sm" : "sr-only"}>{notice}</p>
      <SeatCanvas
        seats={placed} layout={layout} ariaLabel="Hall map. Use the arrow keys to go from seat to seat, and Enter to choose one."
        seatClass={seatClass} textClass={textClass} seatLabel={label} isDisabled={sold} isPressed={isChosen} onSeatClick={(seat) => tap(seat.id)}
        heightClass="h-[24rem] md:h-[32rem]"
      />
      <ul aria-label="What the seats mean" className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
        <li className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded-sm bg-primary" aria-hidden="true" />Chosen</li>
        <li className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded-sm bg-muted-foreground/25" aria-hidden="true" />Sold</li>
        {offSale > 0 && <li className="flex items-center gap-1.5"><span className="h-3.5 w-3.5 rounded-sm border border-dashed border-muted-foreground" aria-hidden="true" />Kept off sale online ({offSale}). You can still sell or give it here.</li>}
        {seats.some((seat) => seat.accessible) && <li className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-info" aria-hidden="true" />Wheelchair seat</li>}
        {seats.some((seat) => seat.companionOf) && <li className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />Companion seat</li>}
        {seats.some((seat) => seat.limitedView) && <li className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />Limited view</li>}
      </ul>
      {selected.length >= MAX_COUNTER_TICKETS && <p className="text-sm text-muted-foreground">This is the most one sale can hold. Make another sale for more.</p>}
    </div>
  );
});
