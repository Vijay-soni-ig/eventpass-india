import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useSaveHall, type SaveHallInput } from "@/hooks/useEventSeats";
import { ApiError } from "@/lib/apiClient";
import type { SeatLayout } from "@/lib/seatMap";

const CUTOFFS: Array<[number, string]> = [[0, "Until the event starts"], [2, "Until 2 hours before"], [24, "Until 1 day before"], [48, "Until 2 days before"], [168, "Until 7 days before"]];

/** What visitors may do with seats by themselves. Both are on until the organizer switches them off. */
export function SeatRules({ eventId, layout }: { eventId: string; layout: SeatLayout }) {
  const save = useSaveHall(eventId);
  const changes = layout.seatChangesAllowed ?? true;
  const cutoff = layout.seatChangeCutoffHours ?? 0;
  const store = (data: SaveHallInput, done: string) => save.mutate(data, {
    onSuccess: () => toast.success(done),
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "We couldn't save that. Please try again."),
  });
  const cutoffs = CUTOFFS.some(([hours]) => hours === cutoff) ? CUTOFFS : [...CUTOFFS, [cutoff, `Until ${cutoff} hours before`] as [number, string]];

  return (
    <div className="space-y-4 rounded-md border p-3">
      <h3 className="text-sm font-semibold">What visitors can do</h3>
      <div className="space-y-2">
        <div className="flex items-start gap-3">
          <Switch id="seat-changes" className="mt-0.5" checked={changes} disabled={save.isPending} aria-describedby="seat-changes-help"
            onCheckedChange={(on) => store({ seatChangesAllowed: on }, on ? "Visitors can change their own seat." : "Only you can change seats now.")} />
          <div>
            <Label htmlFor="seat-changes">Visitors can change their own seat</Label>
            <p id="seat-changes-help" className="text-sm text-muted-foreground">To a free seat of the same ticket type, at no cost. Their QR code stays the same, and a used ticket can't be changed.</p>
          </div>
        </div>
        {changes && (
          <div className="grid max-w-xs gap-1 pl-14">
            <Label htmlFor="seat-cutoff" className="text-xs text-muted-foreground">Seats can be changed</Label>
            <select id="seat-cutoff" value={cutoff} disabled={save.isPending} onChange={(event) => store({ seatChangeCutoffHours: Number(event.target.value) }, "Saved.")} className="h-11 w-full max-w-xs rounded-md border border-input bg-background px-3 text-sm md:h-10">
              {cutoffs.map(([hours, label]) => <option key={hours} value={hours}>{label}</option>)}
            </select>
          </div>
        )}
      </div>
      <div className="flex items-start gap-3">
        <Switch id="friend-booking" className="mt-0.5" checked={layout.friendBookingAllowed} disabled={save.isPending} aria-describedby="friend-booking-help"
          onCheckedChange={(on) => store({ friendBookingAllowed: on }, on ? "Visitors can book with friends." : "Booking with friends is off.")} />
        <div>
          <Label htmlFor="friend-booking">Visitors can book with friends</Label>
          <p id="friend-booking-help" className="text-sm text-muted-foreground">Someone picks 2 to 10 seats and shares a link; everyone pays for their own. The seats are kept for 15 minutes, and for up to 2 hours once the first friend has paid. Seats nobody pays for go back on sale by themselves.</p>
        </div>
      </div>
    </div>
  );
}
