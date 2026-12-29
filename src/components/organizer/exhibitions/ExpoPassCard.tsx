import { useState } from "react";
import { Link } from "react-router-dom";
import { Stamp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ChoiceButtons } from "@/components/ui/choice-buttons";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useOrganizerExpoPass, useSaveExpoPass, useTakeDownOffer, type OrganizerExpoPass } from "@/hooks/organizer/useExpoPass";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "We couldn't save that. Please try again.");
const count = (n: number, one: string) => `${n.toLocaleString("en-IN")} ${one}${n === 1 ? "" : "s"}`;

function PassDialog({ eventId, data, onClose }: { eventId: string; data: OrganizerExpoPass; onClose: () => void }) {
  const save = useSaveExpoPass(eventId);
  const [stampsNeeded, setStampsNeeded] = useState(data.stampsNeeded ?? 5);
  const [error, setError] = useState("");
  const submit = () => save.mutate({ enabled: true, stampsNeeded }, {
    onSuccess: () => { toast.success("The Expo Pass is on. Exhibitors can now print their sign and add offers."); onClose(); },
    onError: (err) => setError(errorText(err)),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="max-h-[100dvh] max-w-md overflow-y-auto sm:max-h-[90vh]">
        <DialogHeader>
          <DialogTitle>Expo Pass</DialogTitle>
          <DialogDescription>Visitors get a stamp at each stall they visit. Enough stamps unlock offers that your exhibitors give and pay for.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <ChoiceButtons label="Stamps to unlock the offers" options={[3, 5, 8, 10]} value={stampsNeeded} onChange={(value) => { setStampsNeeded(value); setError(""); }} />
          {data.exhibitors < stampsNeeded && <p role="status" className="rounded-lg bg-warning/10 p-3 text-sm">You have {count(data.exhibitors, "confirmed exhibitor")} so far. Visitors need at least {stampsNeeded} stalls to reach this.</p>}
          {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
        </div>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button type="button" onClick={submit} disabled={save.isPending}>{save.isPending ? "Saving..." : data.enabled ? "Save" : "Turn on"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The organizer's Expo Pass: on or off, how it is going, and the exhibitors' offers. Hidden while it is off for everybody. */
export function ExpoPassCard({ eventId, canEdit }: { eventId: string; canEdit: boolean }) {
  const { data } = useOrganizerExpoPass(eventId);
  const save = useSaveExpoPass(eventId);
  const takeDown = useTakeDownOffer(eventId);
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  if (!data?.available || (!data.enabled && !canEdit)) return null;
  const open = data.offers.filter((offer) => !offer.stopped);

  const turnOff = async () => {
    const sure = await confirm({ title: "Turn off the Expo Pass?", description: "Visitors can't collect stamps or use offers any more. Nothing is lost: turn it on again and their stamps are back.", confirmLabel: "Turn it off", cancelLabel: "Keep it on" });
    if (!sure) return;
    save.mutate({ enabled: false, stampsNeeded: data.stampsNeeded ?? 5 }, { onSuccess: () => toast.success("The Expo Pass is off."), onError: (err) => toast.error(errorText(err)) });
  };
  const remove = async (offer: OrganizerExpoPass["offers"][number]) => {
    const sure = await confirm({ title: `Take down "${offer.title}"?`, description: `Visitors no longer see it and ${offer.companyName ?? "the exhibitor"} can't give it out any more. This can't be undone, but they can add a new one.`, confirmLabel: "Take it down", cancelLabel: "Keep it", destructive: true });
    if (sure) takeDown.mutate(offer.id, { onSuccess: () => toast.success("The offer is gone."), onError: (err) => toast.error(errorText(err)) });
  };

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-4" data-testid="expo-pass-card">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 font-semibold"><Stamp className="h-5 w-5 text-primary" aria-hidden="true" />Expo Pass</h3>
          <p className="text-sm text-muted-foreground">
            {data.enabled ? `On: ${data.stampsNeeded} stamps unlock the offers. ${data.stamps > 0 ? `${count(data.visitors, "visitor")} collected ${count(data.stamps, "stamp")} so far.` : "No stamps yet."}` : "Visitors collect a stamp at each stall and unlock offers from your exhibitors."}
          </p>
          {!data.leadsOn && <p className="text-sm text-muted-foreground">Needs Leads, because exhibitors use its scanner. <Link to={`/organizer/events/${eventId}/edit`} className="text-primary hover:underline">Turn on Leads</Link></p>}
        </div>
        {canEdit && data.leadsOn && (
          <div className="flex shrink-0 gap-2">
            {data.enabled && <Button variant="ghost" disabled={save.isPending} onClick={() => void turnOff()}>Turn off</Button>}
            <Button variant="outline" onClick={() => setEditing(true)}>{data.enabled ? "Change" : "Set up"}</Button>
          </div>
        )}
      </div>
      {data.enabled && (
        <details className="border-t border-border pt-3 text-sm">
          <summary className="cursor-pointer font-medium">{open.length === 0 ? "No offers from exhibitors yet" : `${count(open.length, "offer")} from exhibitors`}</summary>
          {open.length === 0 ? <p className="mt-2 text-muted-foreground">Exhibitors add them from their dashboard, under Leads, Expo Pass.</p> : (
            <ul className="mt-2 divide-y divide-border">
              {open.map((offer) => (
                <li key={offer.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="break-words font-medium">{offer.title}</p>
                    <p className="break-words text-xs text-muted-foreground">{[offer.companyName, offer.details].filter(Boolean).join(" · ")}</p>
                  </div>
                  <p className="text-muted-foreground">{offer.quantity === null ? `${offer.used} used` : `${offer.used} of ${offer.quantity} used`}</p>
                  {canEdit && <Button size="sm" variant="outline" className="h-11 sm:h-9" aria-label={`Take down ${offer.title}`} disabled={takeDown.isPending} onClick={() => void remove(offer)}>Take down</Button>}
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {editing && <PassDialog eventId={eventId} data={data} onClose={() => setEditing(false)} />}
    </div>
  );
}
