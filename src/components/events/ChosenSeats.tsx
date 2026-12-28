import { usePublicSeats } from "@/hooks/usePublicSeats";

/** The seats behind one line of the order, so the buyer sees what they are paying for before they pay. */
export default function ChosenSeats({ eventId, seatIds, group }: { eventId: string; seatIds: string[]; group?: string }) {
  const { data } = usePublicSeats(eventId, group);
  const seats = (data?.seats ?? []).filter((seat) => seatIds.includes(seat.id));
  if (seats.length === 0) return null;
  return (
    <ul aria-label="Your seats" className="space-y-0.5 text-sm text-muted-foreground">
      {seats.map((seat) => (
        <li key={seat.id}>{seat.section}, row {seat.row}, seat {seat.number}{seat.limitedView && <span className="font-medium text-warning-ink"> · Limited view</span>}</li>
      ))}
    </ul>
  );
}
