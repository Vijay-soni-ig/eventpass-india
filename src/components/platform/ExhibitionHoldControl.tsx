import { useState } from "react";
import { PauseCircle, PlayCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ApiError } from "@/lib/apiClient";
import { useExhibitionHold, type PlatformExhibitionDetail } from "@/hooks/platform/usePlatformAdmin";

/**
 * Put a live event on hold (off sale, nobody refunded) or lift the hold. The organizer is told why and
 * cannot reopen it themselves. Cancelling and refunding stay separate.
 */
export function ExhibitionHoldControl({ exhibition }: { exhibition: PlatformExhibitionDetail }) {
  const mutation = useExhibitionHold();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const held = !!exhibition.hold;

  if (exhibition.canHold === false) return null;
  if (!held && exhibition.status !== "live" && exhibition.status !== "paused") return null;

  const submit = () => {
    mutation.mutate(
      { id: exhibition.id, hold: !held, text: text.trim() },
      {
        onSuccess: () => {
          toast.success(held ? "Hold lifted" : "Event is on hold");
          setOpen(false);
          setText("");
        },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : "That didn't work. Please try again."),
      },
    );
  };

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {held ? <PlayCircle className="mr-2 h-4 w-4" aria-hidden="true" /> : <PauseCircle className="mr-2 h-4 w-4" aria-hidden="true" />}
        {held ? "Lift hold" : "Put on hold"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{held ? "Lift the hold?" : "Put this event on hold?"}</DialogTitle>
            <DialogDescription>
              {held
                ? "The event goes back to how it was before the hold. The organizer is told."
                : "It comes off sale straight away. Nobody is refunded and bookings stay as they are. The organizer is told why and cannot reopen it themselves."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="hold-text">{held ? "Note for the organizer (optional)" : "Reason (shown to the organizer)"}</Label>
            <Textarea id="hold-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} rows={3} />
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Keep as is</Button>
            <Button onClick={submit} disabled={mutation.isPending || (!held && text.trim().length < 5)}>
              {held ? "Lift hold" : "Put on hold"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
