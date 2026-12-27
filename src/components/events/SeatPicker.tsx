import { lazy, Suspense, useMemo, useState } from "react";
import { Accessibility, Eye, EyeOff, List, Map as MapIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePublicSeats } from "@/hooks/usePublicSeats";
import { describeChoice, findSeatsTogether, groupSeats, placeSeats, seatAriaLabel, toggleSeatWithCompanion, type PlacedSeat } from "@/lib/seatMap";
import SeatCanvas from "@/components/events/SeatCanvas";
import { LoadBoundary } from "@/components/LoadBoundary";

const SeatViewDialog = lazy(() => import("@/components/events/SeatViewDialog"));

const MAX_QUICK_COUNT = 10;

const LIST_STATE_CLASS = {
  available: "border-border bg-background hover:border-primary hover:bg-primary/10",
  selected: "border-primary bg-primary text-primary-foreground",
  taken: "cursor-not-allowed border-transparent bg-muted text-muted-foreground line-through",
  blocked: "cursor-not-allowed border-transparent bg-muted/50 text-muted-foreground/60",
} as const;

/**
 * The seat map of one ticket type. The visitor taps seats on the hall map (zoom and drag for a big hall), or uses the
 * plain list. The server decides who gets a seat; the map only shows what is free right now.
 */
export default function SeatPicker({ eventId, ticketTypeId, ticketName, priceLabel, lowStock, selected, max, onChange }: {
  eventId: string;
  ticketTypeId: string;
  ticketName: string;
  /** The price of one seat in this section, for example "₹410" or "Free". */
  priceLabel?: string;
  /** The server says this section is nearly sold out. */
  lowStock?: boolean;
  selected: string[];
  max: number;
  onChange: (seatIds: string[]) => void;
}) {
  const { data, isLoading, isError, refetch } = usePublicSeats(eventId);
  const [mode, setMode] = useState<"map" | "list">("map");
  const [want, setWant] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [viewing, setViewing] = useState(false);
  const typeSeats = useMemo(() => (data?.seats ?? []).filter((seat) => seat.ticketTypeId === ticketTypeId), [data, ticketTypeId]);
  // The map shows the whole hall so the visitor sees where the stage and other sections are; only this type can be picked.
  const placed = useMemo(() => placeSeats(data?.seats ?? [], data?.layout), [data]);
  const sections = useMemo(() => groupSeats(typeSeats), [typeSeats]);
  const available = typeSeats.filter((seat) => seat.state === "available").length;

  if (isLoading) return <p className="px-4 pb-4 text-sm text-muted-foreground">Loading the seat map...</p>;
  if (isError) return <p role="alert" className="px-4 pb-4 text-sm text-destructive">We couldn't load the seats. <button type="button" className="underline" onClick={() => void refetch()}>Try again</button></p>;
  if (sections.length === 0) return <p className="px-4 pb-4 text-sm text-muted-foreground">No seats are on sale right now.</p>;

  const limited = typeSeats.filter((seat) => seat.limitedView && selected.includes(seat.id)).map((seat) => seat.id);
  const limit = want === null ? max : Math.min(want, max);
  const countChoices = Array.from({ length: Math.min(max, MAX_QUICK_COUNT) }, (_, index) => index + 1);

  // "How many seats?" first, like a cinema: the best free seats side by side are picked, and the visitor can still change them on the map.
  const chooseCount = (count: number) => {
    setWant(count);
    const ids = findSeatsTogether(typeSeats, count);
    if (ids.length === 0) {
      setNotice(`No ${count} seat${count === 1 ? " is" : "s side by side are"} free. Pick seats on the map instead.`);
      onChange([]);
    } else {
      setNotice("");
      onChange(ids);
    }
  };

  const choose = (seatId: string) => {
    const result = toggleSeatWithCompanion(typeSeats, selected, seatId, limit);
    setNotice(result.notice);
    if (result.selected !== selected) onChange(result.selected);
  };

  const seatClass = (seat: PlacedSeat) => {
    if (seat.ticketTypeId !== ticketTypeId) return "fill-muted/60 stroke-transparent";
    if (selected.includes(seat.id)) return "fill-primary stroke-primary";
    if (seat.state === "available") return "fill-background stroke-border hover:stroke-primary";
    if (seat.state === "blocked") return "fill-muted/50 stroke-transparent";
    return "fill-muted stroke-transparent";
  };
  const textClass = (seat: PlacedSeat) => (selected.includes(seat.id) ? "fill-primary-foreground" : seat.state === "available" && seat.ticketTypeId === ticketTypeId ? "fill-foreground" : "fill-muted-foreground");

  return (
    <div className="space-y-3 border-t px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <p className="text-sm font-medium">{ticketName}{priceLabel ? ` · ${priceLabel}` : ""}{lowStock && available > 0 && <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning-ink">Filling fast</span>}</p>
          <p className="text-sm text-muted-foreground">Choose up to {limit} seat{limit === 1 ? "" : "s"}. {selected.length} chosen, {available} free.</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => setMode(mode === "map" ? "list" : "map")}>
          {mode === "map" ? <><List className="mr-2 h-4 w-4" />Use a simple list</> : <><MapIcon className="mr-2 h-4 w-4" />Show the hall map</>}
        </Button>
      </div>

      {max > 1 && (
        <div className="space-y-2">
          <div role="group" aria-label="How many seats?" className="space-y-1.5">
            <p className="text-sm font-medium">How many seats?</p>
            <div className="flex flex-wrap gap-1.5">
              {countChoices.map((count) => (
                <Button key={count} type="button" size="sm" variant={want === count ? "default" : "outline"} aria-pressed={want === count} aria-label={`${count} seat${count === 1 ? "" : "s"}`} onClick={() => chooseCount(count)} className="h-9 min-w-9 px-3">
                  {count}
                </Button>
              ))}
            </div>
          </div>
          {selected.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => { setNotice(""); onChange([]); }}>Clear my seats</Button>}
        </div>
      )}
      {selected.length > 0 && data?.layout.seatViewEnabled && (
        <Button type="button" variant="outline" onClick={() => setViewing(true)}><Eye className="mr-2 h-4 w-4" aria-hidden="true" />See the view from {selected.length === 1 ? "this seat" : "these seats"}</Button>
      )}
      {viewing && data && selected.length > 0 && (
        <LoadBoundary fallback={<p role="alert" className="text-sm text-destructive">The view couldn't be loaded. Check your connection and reload the page.</p>}>
          <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading the view...</p>}>
            <SeatViewDialog seats={placed} layout={data.layout} seatIds={selected} onClose={() => setViewing(false)} />
          </Suspense>
        </LoadBoundary>
      )}
      {limited.length > 0 && <p role="status" className="flex items-start gap-2 text-sm font-medium text-warning-ink"><EyeOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />Limited view of the stage from {describeChoice(typeSeats, limited)}. Choose another seat if that matters to you.</p>}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}

      {mode === "map" ? (
        <SeatCanvas
          seats={placed}
          layout={data!.layout}
          ariaLabel={`Hall map. Choose seats for ${ticketName}.`}
          seatClass={seatClass}
          textClass={textClass}
          seatLabel={(seat) => seatAriaLabel(seat, selected.includes(seat.id))}
          isDisabled={(seat) => seat.ticketTypeId !== ticketTypeId || (seat.state !== "available" && !selected.includes(seat.id))}
          isPressed={(seat) => selected.includes(seat.id)}
          onSeatClick={(seat) => choose(seat.id)}
        />
      ) : (
        sections.map((section) => (
          <div key={section.section} role="group" aria-label={section.section} className="space-y-2">
            <p className="text-sm font-semibold">{section.section}{priceLabel ? ` · ${priceLabel}` : ""}</p>
            <div className="overflow-x-auto pb-2">
              <div className="inline-grid gap-1.5">
                {section.rows.map((row) => (
                  <div key={row.row} className="flex items-center gap-1.5">
                    <span className="w-8 shrink-0 text-xs font-medium text-muted-foreground" aria-hidden="true">{row.row}</span>
                    {row.seats.map((seat) => {
                      const isSelected = selected.includes(seat.id);
                      const unavailable = seat.state !== "available";
                      return (
                        <button
                          key={seat.id}
                          type="button"
                          aria-label={seatAriaLabel(seat, isSelected)}
                          aria-pressed={isSelected}
                          disabled={unavailable && !isSelected}
                          onClick={() => choose(seat.id)}
                          className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-md border text-xs font-medium transition ${isSelected ? LIST_STATE_CLASS.selected : LIST_STATE_CLASS[seat.state]}`}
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
        ))
      )}

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Seat colours">
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border bg-background" aria-hidden="true" />Available</li>
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-primary" aria-hidden="true" />Your choice</li>
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-muted" aria-hidden="true" />Taken</li>
        <li className="flex items-center gap-1.5"><Accessibility className="h-3.5 w-3.5" aria-hidden="true" />Wheelchair accessible</li>
        {typeSeats.some((seat) => seat.limitedView) && <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-warning" aria-hidden="true" />Limited view of the stage</li>}
        {typeSeats.some((seat) => seat.companionOf) && <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-success" aria-hidden="true" />Companion seat, sold with the wheelchair seat beside it</li>}
      </ul>
    </div>
  );
}
