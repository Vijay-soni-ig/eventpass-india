import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHoldStall, useReleaseStallHold } from "@/hooks/exhibitor/useExhibitions";
import { useExhibitionExhibitors } from "@/hooks/organizer/useExhibitionExhibitors";
import type { Stall } from "@/types/exhibitor";
import { formatShortDate } from "@/lib/dateFormat";

interface HoldStallDialogProps {
  stall: (Stall & { exhibitionId: string; exhibitionName: string }) | null;
  onClose: () => void;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Keep a free stall for one approved exhibitor (optionally until a date), or release an existing hold. */
export function HoldStallDialog({ stall, onClose }: HoldStallDialogProps) {
  const exhibitionId = stall?.exhibitionId ?? "";
  const { data: exhibitors = [], isLoading, isError } = useExhibitionExhibitors(stall ? exhibitionId : undefined);
  const hold = useHoldStall(exhibitionId);
  const release = useReleaseStallHold(exhibitionId);
  const [participationId, setParticipationId] = useState("");
  const [until, setUntil] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (stall) {
      setParticipationId("");
      setUntil(stall.heldUntil ? stall.heldUntil.slice(0, 10) : "");
      setNote(stall.holdNote ?? "");
      setError("");
    }
  }, [stall]);

  if (!stall) return null;
  const label = stall.code ?? stall.id.slice(0, 6);
  const approved = exhibitors.filter((e) => e.status === "approved");
  const busy = hold.isPending || release.isPending;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !stall) return;
    if (!participationId) return setError("Choose the exhibitor to hold this stall for.");
    if (until && until < today()) return setError("The hold must end today or later.");
    setError("");
    hold.mutate(
      { stallId: stall.id, participationId, heldUntil: until || null, note: note.trim() || null },
      {
        onSuccess: (result) => {
          toast.success(`Stall ${label} is held for ${result.heldForName}.`);
          onClose();
        },
        onError: (err) => setError(err instanceof Error ? err.message : "Could not hold the stall."),
      }
    );
  }

  function releaseHold() {
    if (busy || !stall) return;
    release.mutate(stall.id, {
      onSuccess: () => {
        toast.success(`Stall ${label} is open to everyone again.`);
        onClose();
      },
      onError: (err) => setError(err instanceof Error ? err.message : "Could not release the hold."),
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Hold stall {label}</DialogTitle>
            <DialogDescription>
              Keeps the stall for one approved exhibitor. Everyone else sees it as reserved and cannot take it. The exhibitor reserves it as usual and the hold ends.
            </DialogDescription>
          </DialogHeader>

          {stall.holdActive && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm">
              <span>
                Currently held for <strong>{stall.heldForName}</strong>
                {stall.heldUntil ? ` until ${formatShortDate(stall.heldUntil)}` : " until you release it"}.
              </span>
              <Button type="button" size="sm" variant="outline" onClick={releaseHold} disabled={busy}>
                {release.isPending ? "Releasing..." : "Release hold"}
              </Button>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="hold-exhibitor">{stall.holdActive ? "Change to another exhibitor" : "Hold for"}</Label>
            <Select value={participationId} onValueChange={setParticipationId} disabled={isLoading || approved.length === 0}>
              <SelectTrigger id="hold-exhibitor">
                <SelectValue placeholder={isLoading ? "Loading exhibitors..." : approved.length === 0 ? "No approved exhibitors yet" : "Choose an exhibitor"} />
              </SelectTrigger>
              <SelectContent>
                {approved.map((e) => (
                  <SelectItem key={e.id} value={e.id}>
                    {e.business?.companyName ?? "Exhibitor"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {isError && <p className="text-xs text-destructive">Couldn't load this exhibition's exhibitors.</p>}
            {!isLoading && !isError && approved.length === 0 && (
              <p className="text-xs text-muted-foreground">Only approved exhibitors can have a stall held. Approve an application first.</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="hold-until">Hold until (optional)</Label>
              <Input id="hold-until" type="date" min={today()} value={until} onChange={(e) => setUntil(e.target.value)} />
              <p className="text-xs text-muted-foreground">Blank = until you release it.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="hold-note">Note (only you see it)</Label>
              <Input id="hold-note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. promised at roadshow" />
            </div>
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || approved.length === 0}>
              {hold.isPending ? "Saving..." : stall.holdActive ? "Change hold" : "Hold stall"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
