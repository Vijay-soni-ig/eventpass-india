import { useState } from "react";
import { Link } from "react-router-dom";
import { MessageSquareWarning, Star } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { ApiError } from "@/lib/apiClient";
import { getPublicEventPath } from "@/lib/publicUrls";
import { RATING_WORDS } from "@/lib/ratingWords";
import { useDecideCommentReport, usePlatformCommentReports, type ReportedComment } from "@/hooks/platform/usePlatformAdmin";

const day = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "No date");

/** Comments shown on event pages ("What people said") that visitors reported. Keep them, or take them down for good. */
export default function PlatformCommentReports() {
  const query = usePlatformCommentReports();
  const decide = useDecideCommentReport();
  const [removing, setRemoving] = useState<ReportedComment | null>(null);

  const keep = (item: ReportedComment) =>
    decide.mutate({ feedbackId: item.id, decision: "keep" }, {
      onSuccess: () => toast.success("Comment kept. The reports are closed."),
      onError: (error) => toast.error(error instanceof ApiError ? error.message : "Couldn't keep this comment."),
    });

  const remove = () => {
    if (!removing) return;
    decide.mutate({ feedbackId: removing.id, decision: "remove" }, {
      onSuccess: () => { toast.success("Comment taken down. It is off the event page for good."); setRemoving(null); },
      onError: (error) => toast.error(error instanceof ApiError ? error.message : "Couldn't take this comment down."),
    });
  };

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Reported comments" />
      <PageHeader title="Reported comments" description="Comments organizers show under &quot;What people said&quot; on their event pages, reported by visitors. Keep one to close its reports, or take it down: it leaves the event page and the organizer can't show it again." />
      {query.isLoading ? <LoadingState label="Loading reported comments..." /> :
       query.isError ? <ErrorState description="Couldn't load reported comments." onRetry={() => query.refetch()} /> :
       !query.data || query.data.length === 0 ? <EmptyState icon={MessageSquareWarning} title="No reported comments" description="When a visitor reports a comment on an event page, it appears here." /> :
       <div className="space-y-3">
         {query.data.map((item) => (
           <div key={item.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:flex-row lg:items-start lg:justify-between">
             <div className="min-w-0 space-y-2">
               <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                 <span className="inline-flex" role="img" aria-label={`${item.rating} out of 5 stars: ${RATING_WORDS[item.rating - 1]}`}>
                   {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={n <= item.rating ? "h-4 w-4 fill-warning text-warning" : "h-4 w-4 text-muted-foreground"} aria-hidden="true" />)}
                 </span>
                 <span className="text-sm font-medium">{item.author || "Attendee"}</span>
                 <span className="text-xs text-muted-foreground">{item.shown ? "On the event page" : "No longer on the event page"}</span>
               </div>
               <p className="whitespace-pre-line break-words text-sm">{item.comment || "No comment"}</p>
               {item.reply && <p className="whitespace-pre-line break-words text-sm text-muted-foreground">Organizer's reply: {item.reply}</p>}
               <p className="text-xs text-muted-foreground">
                 <Link to={getPublicEventPath(item.event.id)} className="font-medium text-foreground underline-offset-4 hover:underline">{item.event.title}</Link> · Organizer: {item.organizer.name} · first reported {day(item.firstReportedAt)}
               </p>
               <ul className="space-y-1" aria-label={`${item.reports.length} ${item.reports.length === 1 ? "report" : "reports"}`}>
                 {item.reports.map((report) => (
                   <li key={report.id} className="text-sm">
                     <span className="font-medium">{report.reasonLabel}</span>
                     <span className="text-muted-foreground"> · {day(report.createdAt)}</span>
                     {report.details && <span className="block whitespace-pre-line break-words text-muted-foreground">{report.details}</span>}
                   </li>
                 ))}
               </ul>
             </div>
             <div className="flex shrink-0 gap-2">
               <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => keep(item)}>Keep</Button>
               <Button size="sm" variant="destructive" disabled={decide.isPending} onClick={() => setRemoving(item)}>Take down</Button>
             </div>
           </div>
         ))}
       </div>}

      <AlertDialog open={!!removing} onOpenChange={(open) => { if (!open && !decide.isPending) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Take this comment down?</AlertDialogTitle>
            <AlertDialogDescription>It leaves the event page with the organizer's reply, and the organizer can't show it again. The rating still counts in the event's average.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={decide.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => { event.preventDefault(); remove(); }} disabled={decide.isPending}>Take down</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
