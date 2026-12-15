import { useState } from "react";
import { CalendarCheck } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { ApiError } from "@/lib/apiClient";
import { useDecideEventReview, usePlatformEventReviews, type PendingEventReview } from "@/hooks/platform/usePlatformAdmin";

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "No date");

/** Events whose organizer is new and must be approved before the event can go live. */
export default function PlatformEventReviews() {
  const query = usePlatformEventReviews();
  const decide = useDecideEventReview();
  const [rejecting, setRejecting] = useState<PendingEventReview | null>(null);
  const [reason, setReason] = useState("");

  const approve = (event: PendingEventReview) =>
    decide.mutate({ eventId: event.id, decision: "approve" }, {
      onSuccess: () => toast.success(`${event.title} approved. The organizer can now publish it.`),
      onError: (error) => toast.error(error instanceof ApiError ? error.message : "Couldn't approve this event."),
    });

  const reject = () => {
    if (!rejecting) return;
    decide.mutate({ eventId: rejecting.id, decision: "reject", reason: reason.trim() }, {
      onSuccess: () => { toast.success("Sent back to the organizer with your note."); setRejecting(null); setReason(""); },
      onError: (error) => toast.error(error instanceof ApiError ? error.message : "Couldn't reject this event."),
    });
  };

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Event reviews" />
      <PageHeader title="Event reviews" description="A new organizer's first event waits here before it can go live. Approving does not publish it; the organizer does that, and their later events skip this step." />
      {query.isLoading ? <LoadingState label="Loading events waiting for review..." /> :
       query.isError ? <ErrorState description="Couldn't load the review queue." onRetry={() => query.refetch()} /> :
       !query.data || query.data.length === 0 ? <EmptyState icon={CalendarCheck} title="Nothing waiting for review" description="When review is switched on in System settings, new organizers' first events appear here." /> :
       <div className="space-y-3">
         {query.data.map((event) => (
           <div key={event.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
             <div className="min-w-0">
               <p className="truncate font-medium">{event.title}</p>
               <p className="text-sm text-muted-foreground">{[event.venue, event.city].filter(Boolean).join(", ") || "No venue yet"} · {day(event.startDate)}</p>
               <p className="mt-1 text-xs text-muted-foreground">Organizer: {event.organizer.name} · KYC {event.organizer.kycStatus.replace(/_/g, " ")} · asked {day(event.reviewRequestedAt)}</p>
             </div>
             <div className="flex gap-2">
               <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => { setReason(""); setRejecting(event); }}>Send back</Button>
               <Button size="sm" disabled={decide.isPending} onClick={() => approve(event)}>Approve</Button>
             </div>
           </div>
         ))}
       </div>}

      <Dialog open={!!rejecting} onOpenChange={(open) => { if (!open && !decide.isPending) setRejecting(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send this event back</DialogTitle>
            <DialogDescription>The organizer gets your note by email and in the app, fixes it and publishes again to ask for another review.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="review-reason">What should they fix?</Label>
            <Textarea id="review-reason" rows={4} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejecting(null)} disabled={decide.isPending}>Cancel</Button>
            <Button onClick={reject} disabled={decide.isPending || reason.trim().length < 5}>Send back</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
