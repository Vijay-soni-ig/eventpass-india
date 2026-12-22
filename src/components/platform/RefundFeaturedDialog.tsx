import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatCurrency } from "@/lib/utils";
import { useRefundFeaturedListing, type FeaturedRefundReason, type PlatformFeaturedListing } from "@/hooks/platform/useFeaturedListings";

const REASONS: Array<{ value: FeaturedRefundReason; label: string }> = [
  { value: "CUSTOMER_REQUEST", label: "Buyer asked for it" },
  { value: "DUPLICATE_PAYMENT", label: "Paid twice" },
  { value: "ADMINISTRATIVE", label: "Our decision" },
  { value: "OTHER", label: "Other" },
];

/** Returns the whole fee for a Featured listing. */
export function RefundFeaturedDialog({ listing, onClose }: { listing: PlatformFeaturedListing; onClose: () => void }) {
  const refund = useRefundFeaturedListing();
  const [reason, setReason] = useState<FeaturedRefundReason>("CUSTOMER_REQUEST");
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  // One key per dialog open: a double click replays the same refund instead of starting a second one.
  const idempotencyKey = useMemo(() => `admin-featured-${listing.id}-${crypto.randomUUID()}`, [listing.id]);

  const submit = () => {
    if (note.trim().length < 3) {
      setNoteError("Add a short note explaining the refund.");
      return;
    }
    refund.mutate(
      { id: listing.id, reason, reasonNote: note.trim(), idempotencyKey },
      {
        onSuccess: ({ refund: result }) => {
          if (result.status === "FAILED") toast.error("The payment gateway refused the refund. Nothing was returned, and the listing carries on.");
          else if (result.status === "SUCCEEDED") toast.success("Refund confirmed. The listing has stopped.");
          else toast.success("Refund sent to the gateway. The listing is hidden while we wait for it to confirm.");
          onClose();
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "The refund could not be started."),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !refund.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Refund this Featured listing?</DialogTitle>
          <DialogDescription>
            {formatCurrency(listing.amount)} goes back to {listing.organizerName ?? "the buyer"} in full, and the listing stops showing. This can't be undone.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="featured-refund-reason">Reason</Label>
            <Select value={reason} onValueChange={(v) => setReason(v as FeaturedRefundReason)}>
              <SelectTrigger id="featured-refund-reason"><SelectValue /></SelectTrigger>
              <SelectContent>
                {REASONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="featured-refund-note">Note for the record</Label>
            <Textarea
              id="featured-refund-note"
              rows={3}
              maxLength={1000}
              value={note}
              aria-invalid={noteError ? true : undefined}
              aria-describedby={noteError ? "featured-refund-note-error" : undefined}
              onChange={(e) => {
                setNote(e.target.value);
                if (noteError) setNoteError(null);
              }}
              placeholder="e.g. Event was cancelled a day after paying"
            />
            {noteError && <p id="featured-refund-note-error" className="text-xs text-destructive">{noteError}</p>}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={refund.isPending}>Keep listing</Button>
          <Button variant="destructive" onClick={submit} disabled={refund.isPending}>{refund.isPending ? "Refunding..." : `Refund ${formatCurrency(listing.amount)}`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
