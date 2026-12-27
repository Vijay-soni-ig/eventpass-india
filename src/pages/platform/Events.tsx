import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Search } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { ApiError } from "@/lib/apiClient";
import { formatCurrency } from "@/lib/utils";
import { formatShortDate } from "@/lib/dateFormat";
import { useCancellationPreview, useEventModeration, usePlatformEvents, type PlatformEventRow } from "@/hooks/platform/usePlatformEvents";

const ALL = "all";
const TYPES = ["EXHIBITION", "CONFERENCE", "WORKSHOP", "SEMINAR", "CONCERT", "FESTIVAL", "SPORTS", "COMMUNITY", "OTHER"];
const STATUSES = ["DRAFT", "PUBLISHED", "PAUSED", "COMPLETED", "CANCELLED"];
const label = (v: string) => v.charAt(0) + v.slice(1).toLowerCase();

type Action = { event: PlatformEventRow; kind: "hold" | "release" | "cancel" };

function ActionDialog({ action, onClose }: { action: Action; onClose: () => void }) {
  const moderation = useEventModeration();
  const [text, setText] = useState("");
  const { data: preview, isLoading } = useCancellationPreview(action.kind === "cancel" ? action.event.id : null);
  const { kind, event } = action;
  const needsReason = kind !== "release";

  const submit = () =>
    moderation.mutate(
      { id: event.id, action: kind, text: text.trim() },
      {
        onSuccess: () => {
          toast.success(kind === "hold" ? "Event is on hold" : kind === "release" ? "Hold lifted" : "Cancellation started. Refunds and notices go out in the background.");
          onClose();
        },
        onError: (err) => toast.error(err instanceof ApiError ? err.message : "That didn't work. Please try again."),
      },
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{kind === "hold" ? "Put this event on hold?" : kind === "release" ? "Lift the hold?" : "Cancel this event and refund everyone?"}</DialogTitle>
          <DialogDescription>
            {event.title}.{" "}
            {kind === "hold" && "It comes off sale at once. Nobody is refunded. The organizer is told why and cannot reopen it."}
            {kind === "release" && "The event goes back to how it was before the hold. The organizer is told."}
            {kind === "cancel" && "This can't be undone."}
          </DialogDescription>
        </DialogHeader>
        {kind === "cancel" && (
          <div className="rounded-lg border border-border bg-secondary/40 p-3 text-sm space-y-1" aria-live="polite">
            {isLoading || !preview ? "Counting what will be refunded..." : !preview.canCancel ? "This event can't be cancelled in its current state." : (
              <>
                <p><strong>{preview.refunds.orders}</strong> paid order{preview.refunds.orders === 1 ? "" : "s"} refunded{preview.refunds.totalAmount !== null ? `, ${formatCurrency(preview.refunds.totalAmount)} in total` : ""} ({preview.refunds.ticketOrders} ticket, {preview.refunds.stallBookings} stall).</p>
                <p>{preview.notices.attendees} attendee{preview.notices.attendees === 1 ? "" : "s"} and {preview.notices.exhibitors} exhibitor{preview.notices.exhibitors === 1 ? "" : "s"} are told.</p>
                {(preview.notices.withoutEmail ?? 0) > 0 && <p>{preview.notices.withoutEmail} bought at the counter without an email address: the organizer has to tell them.</p>}
                {(preview.notRefunded.checkedIn + preview.notRefunded.free + preview.notRefunded.directToOrganizer) > 0 && (
                  <p className="text-muted-foreground">Not refunded here: {preview.notRefunded.checkedIn} checked in, {preview.notRefunded.free} free, {preview.notRefunded.directToOrganizer} paid straight to the organizer.</p>
                )}
              </>
            )}
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="event-action-text">{needsReason ? "Reason (shown to the organizer)" : "Note for the organizer (optional)"}</Label>
          <Textarea id="event-action-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} rows={3} />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Keep as is</Button>
          <Button
            variant={kind === "release" ? "default" : "destructive"}
            onClick={submit}
            disabled={moderation.isPending || (needsReason && text.trim().length < 5) || (kind === "cancel" && !preview?.canCancel)}
          >
            {kind === "hold" ? "Put on hold" : kind === "release" ? "Lift hold" : "Cancel event"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Super Admin: every event of every type, with hold and cancel. */
export default function PlatformEvents() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [type, setType] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [heldOnly, setHeldOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<Action | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading, isError, refetch, isFetching } = usePlatformEvents({
    search: search || undefined, type: type === ALL ? undefined : type, status: status === ALL ? undefined : status, held: heldOnly || undefined, page,
  });
  const events = data?.events ?? [];
  const total = data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / 25));
  const filtersActive = Boolean(search || type !== ALL || status !== ALL || heldOnly);

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="All events" />
      <PageHeader title="All events" description="Exhibitions, conferences, workshops and every other event type, across every organizer." />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Search by event, city or organizer" aria-label="Search events" className="pl-9" />
        </div>
        <Select value={type} onValueChange={(v) => { setType(v); setPage(1); }}>
          <SelectTrigger className="w-full lg:w-44" aria-label="Event type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All types</SelectItem>
            {TYPES.map((t) => <SelectItem key={t} value={t}>{label(t)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
          <SelectTrigger className="w-full lg:w-44" aria-label="Status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All status</SelectItem>
            {STATUSES.map((s) => <SelectItem key={s} value={s}>{label(s)}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant={heldOnly ? "default" : "outline"} aria-pressed={heldOnly} onClick={() => { setHeldOnly((v) => !v); setPage(1); }}>On hold only</Button>
      </div>

      {isLoading ? (
        <LoadingState label="Loading events..." />
      ) : isError ? (
        <ErrorState description="Couldn't load events." onRetry={() => refetch()} />
      ) : events.length === 0 ? (
        <EmptyState icon={CalendarDays} title={filtersActive ? "No events match these filters" : "No events yet"} />
      ) : (
        <ul className="bg-card border border-border rounded-xl divide-y divide-border">
          {events.map((e) => (
            <li key={e.id} className="p-4 flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="flex-1 min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium">
                    {e.exhibitionId ? <Link to={`/platform/exhibitions/${e.exhibitionId}`} className="hover:underline">{e.title}</Link> : e.title}
                  </span>
                  <StatusBadge status={e.status.toLowerCase()} />
                  <span className="text-xs rounded-full bg-secondary px-2 py-0.5">{label(e.eventType)}</span>
                  {e.held && <span className="text-xs rounded-full bg-warning/15 text-warning-ink px-2 py-0.5">On hold</span>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {[e.city, e.startDate ? formatShortDate(e.startDate) : null].filter(Boolean).join(" · ") || "No date yet"}
                  {e.organizerId && <> · <Link to={`/platform/organizers/${e.organizerId}`} className="hover:underline text-foreground">{e.organizerName}</Link>{e.organizerSuspended && " (suspended)"}</>}
                </p>
                {e.held && e.holdReason && <p className="text-xs text-muted-foreground">Hold reason: {e.holdReason}</p>}
              </div>
              <div className="flex gap-2 flex-wrap">
                {e.held ? (
                  <Button size="sm" variant="outline" onClick={() => setAction({ event: e, kind: "release" })}>Lift hold</Button>
                ) : (e.status === "PUBLISHED" || e.status === "PAUSED") && (
                  <Button size="sm" variant="outline" onClick={() => setAction({ event: e, kind: "hold" })}>Put on hold</Button>
                )}
                {(e.status === "PUBLISHED" || e.status === "PAUSED") && (
                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => setAction({ event: e, kind: "cancel" })}>Cancel event</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {!isLoading && !isError && total > 0 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span aria-live="polite">Showing {(page - 1) * 25 + 1}-{Math.min(page * 25, total)} of {total.toLocaleString("en-IN")}{isFetching ? " (updating...)" : ""}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}

      {action && <ActionDialog key={`${action.kind}-${action.event.id}`} action={action} onClose={() => setAction(null)} />}
    </div>
  );
}
