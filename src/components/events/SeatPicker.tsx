import { useMemo } from "react";
import { Accessibility } from "lucide-react";
import { usePublicSeats } from "@/hooks/usePublicSeats";
import { groupSeats, seatAriaLabel, toggleSeat } from "@/lib/seatMap";

const STATE_CLASS = {
  available: "border-border bg-background hover:border-primary hover:bg-primary/10",
  selected: "border-primary bg-primary text-primary-foreground",
  taken: "cursor-not-allowed border-transparent bg-muted text-muted-foreground line-through",
  blocked: "cursor-not-allowed border-transparent bg-muted/50 text-muted-foreground/60",
} as const;

/** The seat map of one ticket type. The visitor picks exactly `max` seats or fewer; the server decides who gets them. */
export default function SeatPicker({ eventId, ticketTypeId, ticketName, selected, max, onChange }: {
  eventId: string;
  ticketTypeId: string;
  ticketName: string;
  selected: string[];
  max: number;
  onChange: (seatIds: string[]) => void;
}) {
  const { data, isLoading, isError, refetch } = usePublicSeats(eventId);
  const sections = useMemo(() => groupSeats((data ?? []).filter((seat) => seat.ticketTypeId === ticketTypeId)), [data, ticketTypeId]);

  if (isLoading) return <p className="px-4 pb-4 text-sm text-muted-foreground">Loading the seat map...</p>;
  if (isError) return <p role="alert" className="px-4 pb-4 text-sm text-destructive">We couldn't load the seats. <button type="button" className="underline" onClick={() => void refetch()}>Try again</button></p>;
  if (sections.length === 0) return <p className="px-4 pb-4 text-sm text-muted-foreground">No seats are on sale right now.</p>;

  return (
    <div className="space-y-3 border-t px-4 py-4">
      <p className="text-sm text-muted-foreground">Choose up to {max} seat{max === 1 ? "" : "s"} for {ticketName}. {selected.length} chosen.</p>
      <div className="rounded-md bg-muted py-1 text-center text-xs font-medium uppercase tracking-wide text-muted-foreground" aria-hidden="true">Stage / screen</div>
      {sections.map((section) => (
        <div key={section.section} role="group" aria-label={section.section} className="space-y-2">
          <p className="text-sm font-semibold">{section.section}</p>
          <div className="overflow-x-auto pb-2">
            <div className="inline-grid gap-1.5">
              {section.rows.map((row) => (
                <div key={row.row} className="flex items-center gap-1.5">
                  <span className="w-8 shrink-0 text-xs font-medium text-muted-foreground" aria-hidden="true">{row.row}</span>
                  {row.seats.map((seat) => {
                    const isSelected = selected.includes(seat.id);
                    const unavailable = seat.state !== "available";
                    const look = isSelected ? STATE_CLASS.selected : STATE_CLASS[seat.state];
                    return (
                      <button
                        key={seat.id}
                        type="button"
                        aria-label={seatAriaLabel(seat, isSelected)}
                        aria-pressed={isSelected}
                        disabled={unavailable && !isSelected}
                        onClick={() => onChange(toggleSeat(selected, seat.id, max))}
                        className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-md border text-xs font-medium transition ${look}`}
                      >
                        {seat.number}
                        {seat.accessible && <Accessibility className="absolute -right-1 -top-1 h-3.5 w-3.5 rounded-full bg-background text-primary" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      ))}
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Seat colours">
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded border bg-background" aria-hidden="true" />Available</li>
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-primary" aria-hidden="true" />Your choice</li>
        <li className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-muted" aria-hidden="true" />Taken</li>
        <li className="flex items-center gap-1.5"><Accessibility className="h-3.5 w-3.5" aria-hidden="true" />Wheelchair accessible</li>
      </ul>
    </div>
  );
}
