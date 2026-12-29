import { useState, type FormEvent } from "react";
import { AlarmClock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBusySale, useSaveBusySale } from "@/hooks/organizer/useBusySale";
import { formatDateTime } from "@/lib/dateFormat";
import { isoToLocalInput } from "@/lib/eventTicketForm";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "We couldn't save that. Please try again.");

function OpeningDialog({ eventId, opensAt, onClose }: { eventId: string; opensAt: string | null; onClose: () => void }) {
  const save = useSaveBusySale(eventId);
  const [value, setValue] = useState(isoToLocalInput(opensAt));
  const [error, setError] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const time = new Date(value);
    if (!value || Number.isNaN(time.getTime())) { setError("Choose a day and a time."); return; }
    save.mutate({ stallBookingOpensAt: time.toISOString() }, {
      onSuccess: () => { toast.success("Saved. Approved exhibitors see when stall booking opens."); onClose(); },
      onError: (err) => setError(errorText(err)),
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Stall booking opens</DialogTitle>
          <DialogDescription>Until then exhibitors can look at the map but not take a stall. A stall you hold for someone can be booked right away.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5" noValidate>
          <div className="space-y-2">
            <Label htmlFor="stall-opening">Day and time</Label>
            <Input id="stall-opening" type="datetime-local" value={value} aria-invalid={!!error} aria-describedby={error ? "stall-opening-error" : undefined} onChange={(event) => { setValue(event.target.value); setError(""); }} />
            {error && <p id="stall-opening-error" role="alert" className="text-sm text-destructive-ink">{error}</p>}
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending ? "Saving..." : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** One moment at which stall booking opens for everybody, so the best stalls don't go to whoever was approved first. */
export function StallOpeningCard({ eventId }: { eventId: string }) {
  const { data } = useBusySale(eventId);
  const save = useSaveBusySale(eventId);
  const [editing, setEditing] = useState(false);
  if (!data) return null;
  const opensAt = data.stallBookingOpensAt;
  const ahead = opensAt !== null && Date.parse(opensAt) > Date.now();
  const { waiting, choosing } = data.stalls;
  const remove = () => save.mutate({ stallBookingOpensAt: null }, { onSuccess: () => toast.success("Approved exhibitors can choose a stall right away."), onError: (err) => toast.error(errorText(err)) });

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="stall-opening-card">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 font-semibold"><AlarmClock className="h-5 w-5 text-primary" aria-hidden="true" />Stall booking day</h3>
        <p className="text-sm text-muted-foreground">
          {!opensAt ? "Exhibitors choose a stall as soon as you approve them. Set a time to open booking for everybody at once."
            : ahead ? `Opens ${formatDateTime(opensAt)}. Exhibitors who are there at that moment get a random place in line.`
              : `Open since ${formatDateTime(opensAt)}.${waiting + choosing > 0 ? ` ${choosing} choosing and ${waiting} waiting right now.` : ""}`}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {opensAt && <Button variant="ghost" onClick={remove} disabled={save.isPending}>{ahead ? "Open now" : "Remove"}</Button>}
        {(!opensAt || ahead) && <Button variant="outline" onClick={() => setEditing(true)}>{opensAt ? "Change" : "Set a time"}</Button>}
      </div>
      {editing && <OpeningDialog eventId={eventId} opensAt={opensAt} onClose={() => setEditing(false)} />}
    </div>
  );
}
