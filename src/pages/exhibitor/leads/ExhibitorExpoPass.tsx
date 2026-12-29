import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Gift, Printer, Stamp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAddOffer, useExpoPassPlace, useExpoPassPlaces, useNewSign, useStopOffer, type ExpoPassPlace, type ExpoPassPlaceDetail } from "@/hooks/exhibitor/useExhibitorExpoPass";
import { formatEventDays } from "@/lib/eventDates";
import { buildExpoPassSignHtml } from "@/lib/printExpoPassSign";
import { startPrintWindow } from "@/lib/printFloorPlan";

const errorText = (err: unknown) => (err instanceof Error ? err.message : "We couldn't save that. Please try again.");
const placeKey = (place: ExpoPassPlace) => `${place.eventId}:${place.exhibitorBusinessId}`;

function OfferDialog({ place, onClose }: { place: ExpoPassPlace; onClose: () => void }) {
  const add = useAddOffer(place);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [quantity, setQuantity] = useState("");
  const [error, setError] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (title.trim().length < 3) { setError("Say what the visitor gets."); return; }
    const amount = quantity.trim() === "" ? null : Number(quantity);
    if (amount !== null && (!Number.isInteger(amount) || amount < 1)) { setError("Type how many visitors as a whole number, or leave it empty."); return; }
    add.mutate({ title: title.trim(), details: details.trim(), quantity: amount }, {
      onSuccess: () => { toast.success("Visitors can see your offer now."); onClose(); },
      onError: (err) => setError(errorText(err)),
    });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !add.isPending && onClose()}>
      <DialogContent className="max-h-[100dvh] max-w-md overflow-y-auto sm:max-h-[90vh]">
        <DialogHeader>
          <DialogTitle>Add an offer</DialogTitle>
          <DialogDescription>For visitors with enough stamps, once each. You give it at your stall and you pay for it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <div className="space-y-1">
            <Label htmlFor="offer-title">What the visitor gets</Label>
            <Input id="offer-title" maxLength={80} placeholder="For example: free tote bag" value={title} onChange={(event) => { setTitle(event.target.value); setError(""); }} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="offer-details">Anything to know (optional)</Label>
            <Input id="offer-details" maxLength={200} placeholder="For example: with any purchase above ₹500" value={details} onChange={(event) => setDetails(event.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="offer-quantity">For how many visitors (optional)</Label>
            <Input id="offer-quantity" type="number" inputMode="numeric" min={1} placeholder="Empty means no limit" value={quantity} onChange={(event) => { setQuantity(event.target.value); setError(""); }} />
          </div>
          <p className="text-xs text-muted-foreground">Check the words: an offer can't be changed later, only stopped.</p>
          {error && <p role="alert" className="text-sm text-destructive-ink">{error}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={add.isPending}>Cancel</Button>
            <Button type="submit" disabled={add.isPending}>{add.isPending ? "Adding..." : "Add offer"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PlaceView({ place, data }: { place: ExpoPassPlace; data: ExpoPassPlaceDetail }) {
  const stop = useStopOffer(place);
  const newSign = useNewSign(place);
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const running = data.offers.filter((offer) => !offer.stopped);
  const past = data.offers.filter((offer) => offer.stopped);

  const print = () => {
    const page = startPrintWindow();
    if (!page) { toast.error("Your browser blocked the print window. Allow pop-ups for this site and try again."); return; }
    page.print(buildExpoPassSignHtml({ eventTitle: place.eventTitle, companyName: place.companyName ?? "Our stall", qrImage: data.sign.qrImage }));
  };
  const replace = async () => {
    const sure = await confirm({ title: "Make a new code?", description: "Do this if people share a photo of your sign. Signs you already printed stop working, so print the new one.", confirmLabel: "Make a new code", cancelLabel: "Keep this one" });
    if (sure) newSign.mutate(undefined, { onSuccess: () => toast.success("New code ready. Print the sign again."), onError: (err) => toast.error(errorText(err)) });
  };
  const end = async (offer: ExpoPassPlaceDetail["offers"][number]) => {
    const sure = await confirm({ title: `Stop "${offer.title}"?`, description: "Visitors no longer see it and it can't be given any more. You can't start it again, but you can add a new one.", confirmLabel: "Stop the offer", cancelLabel: "Keep it" });
    if (sure) stop.mutate(offer.id, { onSuccess: () => toast.success("The offer is stopped."), onError: (err) => toast.error(errorText(err)) });
  };
  const used = (offer: ExpoPassPlaceDetail["offers"][number]) => (offer.quantity === null ? `${offer.used} used` : `${offer.used} of ${offer.quantity} used`);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <section aria-labelledby="sign-title" className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div className="space-y-1">
          <h2 id="sign-title" className="font-semibold">Your stamp sign</h2>
          <p className="text-sm text-muted-foreground">Hang it where visitors can reach it. They scan it with their phone and get your stamp.</p>
        </div>
        <div className="flex items-center gap-4">
          <img src={data.sign.qrImage} alt="QR code of your stamp sign" className="h-32 w-32 shrink-0 rounded-lg border border-border bg-white p-1" />
          <p className="text-sm"><span className="block font-display text-3xl font-semibold tabular-nums">{data.stamps.toLocaleString("en-IN")}</span><span className="text-muted-foreground">{data.stamps === 1 ? "visitor has" : "visitors have"} your stamp</span></p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={print}><Printer className="mr-2 h-4 w-4" aria-hidden="true" />Print the sign</Button>
          {place.canManage && <Button variant="ghost" onClick={() => void replace()} disabled={newSign.isPending}>Make a new code</Button>}
        </div>
      </section>

      <section aria-labelledby="offers-title" className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div className="space-y-1">
          <h2 id="offers-title" className="font-semibold">Your offers</h2>
          <p className="text-sm text-muted-foreground">Visitors with {data.stampsNeeded} stamps come to your stall to use them. Scan their ticket to hand one over.</p>
        </div>
        {running.length === 0 ? <p className="rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground">No offer yet. A small gift brings visitors to your stall.</p> : (
          <ul className="divide-y divide-border">
            {running.map((offer) => (
              <li key={offer.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium">{offer.title}</p>
                  <p className="break-words text-sm text-muted-foreground">{[offer.details, offer.left === 0 ? "All used" : used(offer)].filter(Boolean).join(" · ")}</p>
                </div>
                {place.canManage && <Button size="sm" variant="outline" className="h-11 sm:h-9" aria-label={`Stop ${offer.title}`} disabled={stop.isPending} onClick={() => void end(offer)}>Stop</Button>}
              </li>
            ))}
          </ul>
        )}
        {place.canManage && (running.length < data.maxOffers
          ? <Button variant="outline" onClick={() => setAdding(true)}><Gift className="mr-2 h-4 w-4" aria-hidden="true" />Add an offer</Button>
          : <p className="text-sm text-muted-foreground">You can have {data.maxOffers} offers at a time. Stop one to add another.</p>)}
        {past.length > 0 && (
          <details className="border-t border-border pt-3 text-sm">
            <summary className="cursor-pointer font-medium">Stopped offers ({past.length})</summary>
            <ul className="mt-2 space-y-1 text-muted-foreground">{past.map((offer) => <li key={offer.id} className="break-words">{offer.title}: {used(offer)}</li>)}</ul>
          </details>
        )}
      </section>
      {adding && <OfferDialog place={place} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** The exhibitor's side of an Expo Pass: the QR sign for the stall and the offers they give. */
export default function ExhibitorExpoPass() {
  const places = useExpoPassPlaces();
  const [picked, setPicked] = useState("");
  const place = places.data?.find((row) => placeKey(row) === picked) ?? places.data?.[0];
  const detail = useExpoPassPlace(place);

  const header = (
    <PageHeader
      title="Expo Pass"
      description={place ? [place.eventTitle, formatEventDays(place.startDate, place.endDate), place.stallCodes.length > 0 ? `Stall ${place.stallCodes.join(", ")}` : null].filter(Boolean).join(" · ") : undefined}
      actions={<Button variant="outline" asChild><Link to="/exhibitor-dashboard/leads"><ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />Leads</Link></Button>}
    />
  );
  if (places.isLoading) return <LoadingState label="Loading your Expo Pass..." />;
  if (places.isError) return <ErrorState description="Couldn't load your Expo Pass." onRetry={() => places.refetch()} />;
  if (!place) return <div className="space-y-6">{header}<EmptyState icon={Stamp} title="No Expo Pass right now" description="When an organizer turns on the Expo Pass for an event where your place is confirmed, your sign and offers are here." /></div>;

  return (
    <div className="space-y-6">
      {header}
      {(places.data?.length ?? 0) > 1 && (
        <div className="max-w-md space-y-1">
          <Label htmlFor="pass-place">Event</Label>
          <Select value={placeKey(place)} onValueChange={setPicked}>
            <SelectTrigger id="pass-place"><SelectValue /></SelectTrigger>
            <SelectContent>{places.data?.map((row) => <SelectItem key={placeKey(row)} value={placeKey(row)}>{row.eventTitle}{row.companyName ? `, ${row.companyName}` : ""}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
      {detail.isLoading ? <LoadingState label="Loading your sign and offers..." /> : detail.isError || !detail.data ? <ErrorState description="Couldn't load your sign and offers." onRetry={() => detail.refetch()} /> : <PlaceView key={placeKey(place)} place={place} data={detail.data} />}
    </div>
  );
}
