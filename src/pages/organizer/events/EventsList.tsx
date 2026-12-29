import { PhoneFilters } from "@/components/ui/phone-filters";
import { useEffect, useState } from "react";
import { eventTypeLabel } from "@/lib/eventLabels";
import { PageHeader } from "@/components/ui/page-header";
import { Link, useNavigate } from "react-router-dom";
import { EventTypeTabs } from "@/components/organizer/EventTypeTabs";
import { Archive, Calendar, CalendarPlus, Copy, Filter, Flag, MapPin, MoreHorizontal, Pencil, Plus, RotateCcw, Search, Send, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { useArchiveExhibition, useRestoreExhibition } from "@/hooks/exhibitor/useExhibitions";
import { useArchiveEvent, useDuplicateEvent, useEvents, usePublishEvent, useRestoreEvent } from "@/hooks/useEvents";
import { getPublishGaps, isDraft } from "@/lib/eventDrafts";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { formatShortDate } from "@/lib/dateFormat";
import { RepeatDialog } from "@/components/organizer/RepeatDialog";

/** Fewer answers than this and a low average is not worth flagging yet. */
const LOW_RATING_MIN_ANSWERS = 3;
/** Averages below this are flagged as a low rating. */
const LOW_RATING_BELOW = 3;

const EVENT_TYPES = [
  ["EXHIBITION", "Exhibition"], ["CONFERENCE", "Conference"], ["WORKSHOP", "Workshop"], ["SEMINAR", "Seminar"], ["CONCERT", "Concert"],
  ["FESTIVAL", "Festival"], ["SPORTS", "Sports"], ["COMMUNITY", "Community"], ["OTHER", "Other"],
] as const;

export default function EventsList() {
  const { user } = useAuth();
  const canCreate = hasOrganizerPermission(user?.roles, "event:create");
  const canUpdate = hasOrganizerPermission(user?.roles, "event:update");
  const canDelete = hasOrganizerPermission(user?.roles, "event:delete");
  const [searchInput, setSearchInput] = useState(""); const [search, setSearch] = useState(""); const [eventType, setEventType] = useState("all");
  const [status, setStatus] = useState("all"); const [sort, setSort] = useState("createdAt_desc");
  const [page, setPage] = useState(1); const [archived, setArchived] = useState(false);
  const [repeatEvent, setRepeatEvent] = useState<{ id: string; title: string; startDate: string } | null>(null);
  // Search once typing pauses, not on every key.
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);
  const { data, isLoading, isError, refetch } = useEvents({ search, eventType: eventType === "all" ? undefined : eventType, status: status === "all" ? undefined : status, sort, archived, page, limit: 20 });
  const archiveEvent = useArchiveEvent(); const restoreEvent = useRestoreEvent(); const publishEvent = usePublishEvent();
  // An exhibition owns its event, so it is archived and restored as an exhibition.
  const archiveExhibition = useArchiveExhibition(); const restoreExhibition = useRestoreExhibition();
  const duplicateEvent = useDuplicateEvent(); const navigate = useNavigate();
  const events = data?.events ?? [];
  const confirm = useConfirm();

  const handleArchive = async (id: string, exhibitionId?: string) => {
    const ok = await confirm({
      title: "Archive this event?",
      description: "It leaves your active event list and public discovery, and its public page stops loading. Tickets, orders and payments are kept, and you can restore it later from Archived.",
      confirmLabel: "Archive event",
      destructive: true,
    });
    if (!ok) return;
    const mutation = exhibitionId ? archiveExhibition : archiveEvent;
    mutation.mutate(exhibitionId ?? id, {
      onSuccess: () => toast.success("Event archived"),
      onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to archive event"),
    });
  };
  const handlePublish = async (id: string, title: string) => {
    const ok = await confirm({
      title: `Publish “${title}”?`,
      description: "Visitors can find it in discovery and open its public page. Ticket sales and registration open for the features you turned on.",
      confirmLabel: "Publish event",
      cancelLabel: "Not yet",
    });
    if (!ok) return;
    publishEvent.mutate(id, {
      onSuccess: () => toast.success("Event published"),
      onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to publish event"),
    });
  };
  const handleDuplicate = async (id: string, title: string) => {
    const ok = await confirm({
      title: `Copy “${title}”?`,
      description: "You get a new draft with the same details, features and ticket types. Dates, ticket sales and attendees are not copied, so pick new dates before you publish.",
      confirmLabel: "Copy event",
      cancelLabel: "Not now",
    });
    if (!ok) return;
    duplicateEvent.mutate(id, {
      onSuccess: (copy) => { toast.success("Draft copy created"); navigate("/organizer/events/" + copy.id + "/edit"); },
      onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to copy event"),
    });
  };
  const handleRestore = async (id: string, exhibitionId?: string) => {
    const ok = await confirm({
      title: "Restore this event?",
      description: "It comes back to your active event list. If it was published and public, it is visible to visitors again straight away.",
      confirmLabel: "Restore event",
    });
    if (!ok) return;
    const mutation = exhibitionId ? restoreExhibition : restoreEvent;
    mutation.mutate(exhibitionId ?? id, {
      onSuccess: () => toast.success("Event restored"),
      onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to restore event"),
    });
  };

  return <div className="space-y-6">
    <EventTypeTabs />
    <PageHeader
      title="Events" description="Create and manage every event your organization runs."
      actions={
        <>
          {canCreate && <Button asChild><Link to="/organizer/events/new"><Plus className="mr-2 h-4 w-4" />Create event</Link></Button>}
        </>
      }
    />
    <div className="flex flex-col gap-3 sm:flex-row">
      <div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input aria-label="Search events" className="pl-9" placeholder="Search events..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
      </div>
      <PhoneFilters active={eventType !== "all" || status !== "all" || archived}>
        <Select value={eventType} onValueChange={(value) => { setEventType(value); setPage(1); }}>
          <SelectTrigger aria-label="Filter by event type" className="w-full sm:w-48"><Filter className="mr-2 h-4 w-4" /><SelectValue placeholder="Event type" /></SelectTrigger>
          <SelectContent><SelectItem value="all">All event types</SelectItem>{EVENT_TYPES.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}>
          <SelectTrigger aria-label="Filter by status" className="w-full sm:w-44"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent><SelectItem value="all">All statuses</SelectItem><SelectItem value="DRAFT">Draft</SelectItem><SelectItem value="PUBLISHED">Published</SelectItem><SelectItem value="PAUSED">Paused</SelectItem><SelectItem value="COMPLETED">Completed</SelectItem><SelectItem value="CANCELLED">Cancelled</SelectItem></SelectContent>
        </Select>
        <Select value={sort} onValueChange={(value) => { setSort(value); setPage(1); }}>
          <SelectTrigger aria-label="Sort events" className="w-full sm:w-44"><SelectValue placeholder="Sort" /></SelectTrigger>
          <SelectContent><SelectItem value="createdAt_desc">Newest</SelectItem><SelectItem value="startDate_asc">Soonest</SelectItem><SelectItem value="startDate_desc">Latest</SelectItem><SelectItem value="title_asc">Title A–Z</SelectItem><SelectItem value="title_desc">Title Z–A</SelectItem></SelectContent>
        </Select>
        <Button variant={archived ? "default" : "outline"} onClick={() => { setArchived(!archived); setPage(1); }}>{archived ? "Showing archived" : "Show archived"}</Button>
      </PhoneFilters>
    </div>
    {isLoading ? <LoadingState label="Loading events..." centered /> : isError ? <ErrorState centered description="Couldn't load your events." onRetry={() => refetch()} /> : events.length === 0 ? (
      <EmptyState icon={Calendar} title={archived ? "No archived events" : "No events found"}
        description={archived ? "Archived events will appear here." : "Create your first event to start selling tickets or taking registrations."}
        action={!archived && canCreate ? <Button asChild><Link to="/organizer/events/new">Create your first event</Link></Button> : undefined} />
    ) : <>
      <div className="grid grid-cols-1 gap-4">{events.map((event) => <div key={event.id} className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-3"><h2 className="font-semibold"><Link to={"/organizer/events/" + event.id} className="hover:text-primary hover:underline">{event.title}</Link></h2>
            <StatusBadge status={event.status === "PUBLISHED" ? "live" : event.status.toLowerCase()} label={event.status.charAt(0) + event.status.slice(1).toLowerCase()} /><span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-medium">{eventTypeLabel(event.eventType)}</span></div>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              {event.city && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{event.city}</span>}
              {event.startDate && <span>{formatShortDate(event.startDate)}</span>}
              {event.category && <span className="text-primary">{event.category.name}</span>}
            </div>
            {event.feedback && (
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="event-list-feedback">
                {event.feedback.count > 0 && event.feedback.average !== null && (
                  <Link to={`/organizer/events/${event.id}/feedback`} className="inline-flex items-center gap-1.5 hover:text-primary hover:underline">
                    <Star className="h-3.5 w-3.5 shrink-0 fill-warning text-warning" aria-hidden="true" />
                    <span className="sr-only">Feedback for {event.title}: rated {event.feedback.average.toFixed(1)} out of 5 from {event.feedback.count} {event.feedback.count === 1 ? "answer" : "answers"}</span>
                    <span aria-hidden="true"><span className="font-medium">{event.feedback.average.toFixed(1)}</span> <span className="text-muted-foreground">· {event.feedback.count} {event.feedback.count === 1 ? "answer" : "answers"}</span></span>
                  </Link>
                )}
                {event.feedback.count >= LOW_RATING_MIN_ANSWERS && event.feedback.average !== null && event.feedback.average < LOW_RATING_BELOW && (
                  <span className="text-xs font-medium text-warning-ink">Low rating</span>
                )}
                {event.feedback.openReports > 0 && (
                  <Link to={`/organizer/events/${event.id}/feedback`} className="inline-flex items-center gap-1.5 text-xs font-medium text-warning-ink hover:underline">
                    <Flag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {event.feedback.openReports === 1 ? "1 comment report waiting" : `${event.feedback.openReports} comment reports waiting`}
                    <span className="sr-only"> on {event.title}</span>
                  </Link>
                )}
              </div>
            )}
            {isDraft(event) && !event.exhibition && (() => {
              const gaps = getPublishGaps(event);
              return gaps.length === 0
                ? <p className="mt-2 text-xs font-medium text-success-ink">Ready to publish</p>
                : <p className="mt-2 text-xs text-muted-foreground">Draft — still needs: {gaps.map((gap) => gap.label.toLowerCase()).join(", ")}</p>;
            })()}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!archived && canUpdate && !event.exhibition && isDraft(event) && getPublishGaps(event).length === 0 && <Button size="sm" onClick={() => handlePublish(event.id, event.title)} disabled={publishEvent.isPending}><Send className="h-4 w-4" aria-hidden="true" />Publish</Button>}
            <Button variant="outline" size="sm" asChild><Link to={"/organizer/events/" + event.id}>Open</Link></Button>
            {canDelete && archived && <Button variant="outline" size="sm" onClick={() => handleRestore(event.id, event.exhibition?.id)} disabled={restoreEvent.isPending || restoreExhibition.isPending}><RotateCcw className="h-4 w-4" aria-hidden="true" />Restore</Button>}
            {!archived && (canUpdate || canDelete || (canCreate && !event.exhibition)) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`More actions for ${event.title}`} disabled={duplicateEvent.isPending || archiveEvent.isPending || archiveExhibition.isPending}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {canUpdate && <DropdownMenuItem asChild><Link to={event.exhibition ? `/organizer/exhibitions/${event.exhibition.id}/details` : "/organizer/events/" + event.id + "/edit"}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />{isDraft(event) ? "Continue editing" : "Edit"}</Link></DropdownMenuItem>}
                  {canCreate && !event.exhibition && <DropdownMenuItem onSelect={() => void handleDuplicate(event.id, event.title)}><Copy className="mr-2 h-4 w-4" aria-hidden="true" />Copy</DropdownMenuItem>}
                  {canCreate && !event.exhibition && event.startDate && <DropdownMenuItem onSelect={() => setRepeatEvent({ id: event.id, title: event.title, startDate: event.startDate!.slice(0, 10) })}><CalendarPlus className="mr-2 h-4 w-4" aria-hidden="true" />Repeat on more dates</DropdownMenuItem>}
                  {canDelete && <>
                    {(canUpdate || (canCreate && !event.exhibition)) && <DropdownMenuSeparator />}
                    <DropdownMenuItem onSelect={() => void handleArchive(event.id, event.exhibition?.id)}><Archive className="mr-2 h-4 w-4" aria-hidden="true" />Archive</DropdownMenuItem>
                  </>}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      </div>)}</div>
      <div className="flex items-center justify-between"><p className="text-sm text-muted-foreground" aria-live="polite">{(() => { const total = data?.total ?? 0; const size = data?.pageSize ?? 20; const current = data?.page ?? page; const from = total === 0 ? 0 : (current - 1) * size + 1; return `Showing ${from}–${Math.min(current * size, total)} of ${total} events · Page ${current} of ${Math.max(1, Math.ceil(total / size))}`; })()}</p>
        <div className="flex gap-2"><Button variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
          <Button variant="outline" disabled={!data || page * data.pageSize >= data.total} onClick={() => setPage((value) => value + 1)}>Next</Button></div>
      </div>
    </>}
    {repeatEvent && <RepeatDialog key={repeatEvent.id} source={{ kind: "event", id: repeatEvent.id }} name={repeatEvent.title} startDate={repeatEvent.startDate} open onOpenChange={(open) => { if (!open) setRepeatEvent(null); }} />}
  </div>;
}
