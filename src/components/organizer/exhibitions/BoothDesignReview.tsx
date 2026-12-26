import { useState } from "react";
import { Building2, Check, ChevronDown, ChevronUp } from "lucide-react";
import { toast } from "sonner";
import { BoothPreview, type PreviewStall } from "@/components/floorplan/BoothPreview";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ErrorState } from "@/components/ui/error-state";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { useBoothDesigns, useReviewBoothDesign, type BoothDecision, type SentBoothDesign } from "@/hooks/organizer/useBoothDesigns";
import { BOOTH_STATUS, drawnDesign, stallsLabel } from "@/lib/boothDesign";
import { formatShortDate } from "@/lib/dateFormat";
import { businessDisplayName } from "@/lib/exhibitorBusinessName";
import { sortByStallCode } from "@/lib/stallCodes";
import { resolveAssetUrl } from "@/lib/utils";

const NOTE_LIMIT = 500;
const PLAIN_STALL: PreviewStall = { code: null };

/** The booth designs exhibitors sent for the 3D hall. Not there at all until the first one comes in. */
export function BoothDesignReview({ exhibitionId, canManage }: { exhibitionId: string; canManage: boolean }) {
  const { data, isError, refetch } = useBoothDesigns(exhibitionId);
  const [showReviewed, setShowReviewed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  // A failed reload keeps what is shown, and with it an open design and the note being written.
  if (isError && !data) return <ErrorState description="Couldn't load the booth designs." onRetry={() => refetch()} />;
  const designs = data ?? [];
  if (designs.length === 0) return null;
  const waiting = designs.filter((row) => row.status === "pending");
  const reviewed = designs.filter((row) => row.status !== "pending");
  const shown = showReviewed ? [...waiting, ...reviewed] : waiting;

  return (
    <section aria-labelledby="booth-designs" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="booth-designs" className="text-xl font-semibold">Booth designs</h2>
          <p className="text-sm text-muted-foreground">
            {waiting.length > 0
              ? `${waiting.length} ${waiting.length === 1 ? "design waits" : "designs wait"} for you. Visitors see a design in the 3D hall once you approve it.`
              : "No design is waiting for you."}
          </p>
        </div>
        {reviewed.length > 0 && (
          <Button variant="outline" size="sm" aria-expanded={showReviewed} onClick={() => setShowReviewed((on) => !on)}>
            {showReviewed ? <ChevronUp className="mr-2 h-4 w-4" aria-hidden="true" /> : <ChevronDown className="mr-2 h-4 w-4" aria-hidden="true" />}
            {showReviewed ? "Hide reviewed" : `Show reviewed (${reviewed.length})`}
          </Button>
        )}
      </div>
      {shown.length > 0 && (
        <ul className="space-y-3">
          {shown.map((row) => {
            const name = businessDisplayName(row.companyName);
            const logo = resolveAssetUrl(row.logoUrl);
            return (
              <li key={row.participationId} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 gap-3">
                  {logo ? (
                    <img src={logo} alt="" className="h-12 w-12 shrink-0 rounded-lg border border-border object-contain" />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <Building2 className="h-5 w-5 text-muted-foreground" aria-hidden />
                    </div>
                  )}
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold">{name}</h3>
                      <StatusBadge status={BOOTH_STATUS[row.status].tone} label={BOOTH_STATUS[row.status].label} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {[stallsLabel(row.stalls), `Sent ${formatShortDate(row.submittedAt)}`, row.inHall && row.status !== "approved" && "An earlier design is in the hall"].filter(Boolean).join(" · ")}
                    </p>
                    {row.reviewNote && <p className="whitespace-pre-line break-words text-sm text-muted-foreground">Your note: {row.reviewNote}</p>}
                  </div>
                </div>
                <Button size="sm" variant="outline" className="shrink-0" aria-label={`${row.status === "pending" && canManage ? "Review" : "View"} the design of ${name}`} onClick={() => setOpenId(row.participationId)}>
                  {row.status === "pending" && canManage ? "Review" : "View"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <DesignDialog exhibitionId={exhibitionId} canManage={canManage} row={designs.find((row) => row.participationId === openId) ?? null} onClose={() => setOpenId(null)} />
    </section>
  );
}

function DesignDialog({ exhibitionId, canManage, row, onClose }: { exhibitionId: string; canManage: boolean; row: SentBoothDesign | null; onClose: () => void }) {
  return (
    <Dialog open={row !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      {/* A new key when the exhibitor sends another design meanwhile: what was typed was about the one before. */}
      {row && <DesignDialogContent key={`${row.participationId}-${row.version}`} exhibitionId={exhibitionId} canManage={canManage} row={row} onClose={onClose} />}
    </Dialog>
  );
}

function DesignDialogContent({ exhibitionId, canManage, row, onClose }: { exhibitionId: string; canManage: boolean; row: SentBoothDesign; onClose: () => void }) {
  const review = useReviewBoothDesign(exhibitionId);
  const [note, setNote] = useState("");
  const [noteMissing, setNoteMissing] = useState(false);
  const name = businessDisplayName(row.companyName);
  const waiting = row.status === "pending";
  // Something can be sent back while it waits, or taken out while visitors see it.
  const deciding = review.isPending ? review.variables?.decision : undefined;
  const canSendBack = canManage && (waiting || row.inHall);

  const decide = (decision: BoothDecision) => {
    if (decision !== "approved" && !note.trim()) {
      setNoteMissing(true);
      document.getElementById("booth-note")?.focus();
      return;
    }
    review.mutate(
      { participationId: row.participationId, version: row.version, decision, ...(decision !== "approved" ? { note: note.trim() } : {}) },
      {
        onSuccess: () => {
          toast.success(decision === "approved" ? "Design approved. Visitors now see it in the 3D hall." : decision === "taken_out" ? "Design taken out of the hall" : "Sent back with your note");
          onClose();
        },
        onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't save your decision"),
      }
    );
  };

  return (
    <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Booth design of {name}</DialogTitle>
        <DialogDescription>
          {waiting
            ? row.inHall ? "A changed design. Visitors see the one before it until you approve this one." : "Visitors see it in the 3D hall once you approve it."
            : row.status === "approved" ? "Visitors see this design in the 3D hall." : row.inHall ? "You asked for changes. Visitors still see the design before this one." : "You asked for changes. Visitors do not see it."}
        </DialogDescription>
      </DialogHeader>
      <DesignPicture row={row} name={name} />
      {canSendBack && (
        <div className="space-y-2">
          <Label htmlFor="booth-note">What should change <span className="font-normal text-muted-foreground">(only needed when you {waiting ? "ask for changes" : "take it out"})</span></Label>
          <Textarea
            id="booth-note"
            rows={3}
            maxLength={NOTE_LIMIT}
            value={note}
            onChange={(event) => { setNote(event.target.value); setNoteMissing(false); }}
            placeholder="For example: please take the price off the banner."
            aria-invalid={noteMissing}
            aria-describedby={noteMissing ? "booth-note-error booth-note-help" : "booth-note-help"}
          />
          {noteMissing && <p id="booth-note-error" role="alert" className="text-sm text-destructive">Write what should change, so the exhibitor knows what to do.</p>}
          <p id="booth-note-help" className="text-xs text-muted-foreground">The exhibitor sees this note. {note.length}/{NOTE_LIMIT}</p>
        </div>
      )}
      {canSendBack && (
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant={waiting ? "outline" : "destructive"} disabled={review.isPending} onClick={() => decide(waiting ? "changes_requested" : "taken_out")}>
            {deciding && deciding !== "approved" ? (waiting ? "Sending..." : "Taking out...") : waiting ? "Ask for changes" : "Take out of the hall"}
          </Button>
          {waiting && (
            <Button disabled={review.isPending} onClick={() => decide("approved")}>
              <Check className="mr-2 h-4 w-4" aria-hidden="true" />
              {deciding === "approved" ? "Approving..." : "Approve"}
            </Button>
          )}
        </DialogFooter>
      )}
    </DialogContent>
  );
}

/** Kept apart from the note, so typing does not draw the stall again. */
function DesignPicture({ row, name }: { row: SentBoothDesign; name: string }) {
  const [design] = useState(() => drawnDesign(row.design));
  const [stall] = useState(() => sortByStallCode(row.stalls)[0] ?? PLAIN_STALL);
  return <BoothPreview design={design} name={name} logoUrl={row.logoUrl} stall={stall} pictureClassName="h-56 sm:h-72" />;
}
