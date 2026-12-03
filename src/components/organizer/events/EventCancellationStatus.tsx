import { Link } from "react-router-dom";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { StatusBadge } from "@/components/ui/status-badge";
import { useEventCancellation, useRetryCancellationRefunds } from "@/hooks/useEvents";
import { describeCancellation, ISSUE_KIND_LABEL } from "@/lib/eventCancellationView";
import { formatInr } from "@/lib/eventLifecycleConfirm";

const TONE_BADGE = {
  progress: { status: "in_progress", label: "In progress" },
  waiting: { status: "pending", label: "Awaiting provider" },
  success: { status: "resolved", label: "Done" },
  attention: { status: "failed", label: "Needs attention" },
} as const;

/**
 * Refund and notice progress for a cancelled event. The server does the work
 * (server/src/lib/eventCancellation.ts); this only reads its status and lets an
 * organizer with payment rights retry failed refunds.
 */
export default function EventCancellationStatus({ eventId, canRetry }: { eventId: string; canRetry: boolean }) {
  const { data: status, isLoading, isError, refetch } = useEventCancellation(eventId);
  const retry = useRetryCancellationRefunds();

  if (isLoading) {
    return (
      <Card aria-busy="true">
        <CardContent className="pt-6 text-sm text-muted-foreground">Loading refund progress...</CardContent>
      </Card>
    );
  }
  if (isError) {
    return (
      <Card role="alert">
        <CardContent className="space-y-3 pt-6 text-sm">
          <p>Couldn't load refund progress.</p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>Try again</Button>
        </CardContent>
      </Card>
    );
  }
  if (!status) {
    // Cancelled before automatic refunds existed: nothing was refunded for it.
    return (
      <Card>
        <CardContent className="pt-6 text-sm text-muted-foreground">
          This event was cancelled before refunds were automatic. Refund any paid orders from <Link className="underline" to="/organizer/payments">Payments</Link>.
        </CardContent>
      </Card>
    );
  }

  const view = describeCancellation(status);
  const badge = TONE_BADGE[view.tone];
  const failedIssues = status.issues.filter((issue) => issue.status === "failed");
  const skippedIssues = status.issues.filter((issue) => issue.status === "skipped");

  return (
    <Card role="region" aria-label="Cancellation refunds">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle>Cancellation refunds</CardTitle>
        <StatusBadge status={badge.status} label={badge.label} />
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div aria-live="polite">
          <p className="font-medium">{view.headline}</p>
          <p className="mt-1 text-muted-foreground">{view.detail}</p>
        </div>
        {status.counts.total > 0 && (
          <Progress value={view.percentDone} aria-label={`${view.percentDone}% of orders settled`} />
        )}
        {view.rows.length > 0 && (
          <dl className="grid gap-2 sm:grid-cols-2">
            {view.rows.map((row) => (
              <div key={row.key} className="flex items-baseline justify-between gap-3 rounded-md border px-3 py-2">
                <dt className="text-muted-foreground">{row.label}</dt>
                <dd className="text-right font-medium tabular-nums">
                  {row.count.toLocaleString("en-IN")}
                  {row.amount && <span className="ml-2 font-normal text-muted-foreground">{row.amount}</span>}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <p className="text-muted-foreground">
          {status.noticesQueued
            ? "Ticket holders, registrants and exhibitors have been sent an in-app message and an email."
            : "Messages to attendees and exhibitors go out as soon as the job starts."}
        </p>

        {failedIssues.length > 0 && (
          <div className="space-y-2">
            <p className="font-medium">Failed refunds</p>
            <ul className="space-y-1">
              {failedIssues.map((issue) => (
                <li key={issue.itemId} className="rounded-md border border-destructive/30 px-3 py-2">
                  <span className="font-medium">{ISSUE_KIND_LABEL[issue.kind]}</span>
                  {issue.amount !== null && <span className="ml-2 tabular-nums">{formatInr(issue.amount)}</span>}
                  {issue.reason && <span className="block text-muted-foreground">{issue.reason}</span>}
                </li>
              ))}
            </ul>
            {canRetry && status.canRetry && (
              <Button
                variant="outline"
                disabled={retry.isPending}
                onClick={() =>
                  retry.mutate(eventId, {
                    onSuccess: (result) => toast.success(result.requeued > 0 ? `Retrying ${result.requeued} refund${result.requeued === 1 ? "" : "s"}` : "Nothing to retry"),
                    onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't retry the refunds"),
                  })
                }
              >
                <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
                {retry.isPending ? "Retrying..." : "Retry failed refunds"}
              </Button>
            )}
          </div>
        )}

        {skippedIssues.length > 0 && (
          <details className="rounded-md border px-3 py-2">
            <summary className="cursor-pointer font-medium">Not refunded automatically ({skippedIssues.length})</summary>
            <ul className="mt-2 space-y-1 text-muted-foreground">
              {skippedIssues.map((issue) => (
                <li key={issue.itemId}>{ISSUE_KIND_LABEL[issue.kind]}{issue.amount !== null ? ` · ${formatInr(issue.amount)}` : ""}: {issue.reason}</li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
