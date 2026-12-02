import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Calendar, ChevronDown, ExternalLink, MapPin, RotateCcw, Trash2, Users } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { lifecycleConfirmCopy, type LifecycleTarget } from "@/lib/eventLifecycleConfirm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import ShareEventLinks from "@/components/organizer/ShareEventLinks";
import UniversalEventWorkspaceNav from "@/components/organizer/events/UniversalEventWorkspaceNav";
import { eventSummaryQueryKey, fetchEventSummary, useArchiveEvent, useEvent, useEventModules, usePublishEvent, useRestoreEvent, useUpdateEvent, type EventStatus, type EventSummary } from "@/hooks/useEvents";

import { getPublishGaps, isDraft } from "@/lib/eventDrafts";
const MODULE_LABELS: Record<string, string> = {
  EXHIBITION: "Exhibition",
  REGISTRATION: "Registration",
  TICKETING: "Ticketing",
  EXHIBITORS: "Exhibitors",
  STALL_BOOKING: "Stall booking",
  FLOOR_PLAN: "Floor plan",
  CHECK_IN: "Check-in",
  LEADS: "Lead capture",
  SPEAKERS: "Speakers",
  SESSIONS: "Sessions",
  SPONSORS: "Sponsors",
  PARTNERS: "Partners",
  VENDORS: "Vendors",
  PARTICIPANTS: "Participants",
  ANALYTICS: "Analytics",
  VOLUNTEERS: "Volunteers",
  SEATING: "Seating",
};

const EVENT_TYPE_LABELS: Record<string, string> = {
  EXHIBITION: "Exhibition", CONFERENCE: "Conference", WORKSHOP: "Workshop", SEMINAR: "Seminar", CONCERT: "Concert",
  FESTIVAL: "Festival", SPORTS: "Sports", COMMUNITY: "Community", OTHER: "Other",
};

const STATUS_BADGE: Record<EventStatus, { status: string; label: string }> = {
  DRAFT: { status: "draft", label: "Draft" },
  PUBLISHED: { status: "live", label: "Published" },
  PAUSED: { status: "paused", label: "Paused" },
  COMPLETED: { status: "completed", label: "Completed" },
  CANCELLED: { status: "cancelled", label: "Cancelled" },
};

export default function UniversalEventOverview() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const canUpdate = hasOrganizerPermission(user?.roles, "event:update");
  const canDelete = hasOrganizerPermission(user?.roles, "event:delete");
  const canManageTickets = hasOrganizerPermission(user?.roles, "ticketType:manage");
  const { data: event, isLoading, isError, refetch } = useEvent(id);
  const modulesQuery = useEventModules(id);

  const publishEvent = usePublishEvent();
  const updateEvent = useUpdateEvent();
  const archiveEvent = useArchiveEvent();
  const restoreEvent = useRestoreEvent();
  const confirm = useConfirm();
  const queryClient = useQueryClient();

  const changeLifecycle = async (status: LifecycleTarget) => {
    if (!event) return;
    const labels = { PAUSED: "pause", COMPLETED: "complete", CANCELLED: "cancel" };
    // Load fresh counts so the dialog states who is affected; never block the action on them.
    let summary: EventSummary | null = null;
    try {
      summary = await queryClient.fetchQuery({ queryKey: eventSummaryQueryKey(event.id), queryFn: () => fetchEventSummary(event.id), staleTime: 0 });
    } catch {
      summary = null;
    }
    const copy = lifecycleConfirmCopy(status, event.title, summary);
    const ok = await confirm({
      title: copy.title,
      description: copy.description,
      details: <ul className="list-disc space-y-1 pl-5">{copy.consequences.map((line) => <li key={line}>{line}</li>)}</ul>,
      confirmLabel: copy.confirmLabel,
      cancelLabel: status === "CANCELLED" ? "Keep event" : "Not now",
      destructive: copy.destructive,
      typeToConfirm: copy.typeToConfirm,
    });
    if (!ok) return;
    updateEvent.mutate({ id: event.id, data: { status } }, {
      onSuccess: () => {
        toast.success(status === "CANCELLED" ? "Event cancelled" : status === "PAUSED" ? "Event paused" : "Event marked as completed");
        queryClient.invalidateQueries({ queryKey: eventSummaryQueryKey(event.id) });
      },
      onError: (error) => toast.error(error instanceof Error ? error.message : `Failed to ${labels[status]} event`),
    });
  };

  if (isLoading) return <LoadingState label="Loading event..." />;
  if (isError || !event) {
    return <ErrorState title="Event not found" description="This event could not be loaded." onRetry={() => refetch()} />;
  }

  const enabledModules = (modulesQuery.data ?? []).filter((module) => module.enabled);
  const participantModules = new Set(["PARTICIPANTS", "SPEAKERS", "SPONSORS", "PARTNERS", "VENDORS"]);
  const participantsEnabled = enabledModules.some((module) => participantModules.has(module.moduleType));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link to="/organizer/events" aria-label="Back to events"><ArrowLeft className="h-5 w-5" /></Link>
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-page-title truncate">{event.title}</h1>
            <Badge variant="secondary">{EVENT_TYPE_LABELS[event.eventType] ?? event.eventType}</Badge>
            <StatusBadge status={STATUS_BADGE[event.status]?.status ?? "inactive"} label={STATUS_BADGE[event.status]?.label ?? event.status} />
            {event.exhibition && <Badge variant="outline">Exhibition module</Badge>}
            {event.archivedAt && <Badge variant="destructive">Archived</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Universal Event workspace</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!event.archivedAt && event.status !== "DRAFT" && <ShareEventLinks eventId={event.id} exhibitionId={event.exhibition?.id ?? null} />}
          {canUpdate && !event.archivedAt && <Button asChild variant="outline">
            <Link to={`/organizer/events/${event.id}/edit`}>Edit event <ExternalLink className="ml-2 h-4 w-4" /></Link>
          </Button>}
          {canDelete && !event.archivedAt && <Button variant="ghost" className="text-destructive" onClick={async () => {
            const ok = await confirm({
              title: "Archive this event?",
              description: "It leaves your active event list and public discovery, and its public page stops loading. Tickets, orders and payments are kept, and you can restore it later from Archived.",
              confirmLabel: "Archive event",
              destructive: true,
            });
            if (!ok) return;
            archiveEvent.mutate(event.id, {
              onSuccess: () => toast.success("Event archived"),
              onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to archive event"),
            });
          }} disabled={archiveEvent.isPending}><Trash2 className="mr-2 h-4 w-4" />Archive</Button>}
          {canDelete && event.archivedAt && <Button variant="outline" onClick={async () => {
            const ok = await confirm({
              title: "Restore this event?",
              description: "It comes back to your active event list. If it was published and public, it is visible to visitors again straight away.",
              confirmLabel: "Restore event",
            });
            if (!ok) return;
            restoreEvent.mutate(event.id, {
              onSuccess: () => toast.success("Event restored"),
              onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to restore event"),
            });
          }} disabled={restoreEvent.isPending}><RotateCcw className="mr-2 h-4 w-4" />Restore</Button>}
        </div>
      </div>

      <UniversalEventWorkspaceNav eventId={event.id} />

      {isDraft(event) && !event.exhibition && (() => {
        const gaps = getPublishGaps(event);
        return (
          <Card className="border-warning/30 bg-warning/5" role="status">
            <CardContent className="pt-6 text-sm">
              <p className="font-medium">This event is a draft — only your team can see it.</p>
              {gaps.length > 0 ? (
                <>
                  <p className="mt-1 text-muted-foreground">Add these before you can publish:</p>
                  <ul className="mt-2 list-disc space-y-0.5 pl-5">{gaps.map((gap) => <li key={gap.key}>{gap.label}</li>)}</ul>
                  {canUpdate && <Button asChild size="sm" className="mt-3"><Link to={`/organizer/events/${event.id}/edit`}>Continue editing</Link></Button>}
                </>
              ) : (
                <p className="mt-1 text-muted-foreground">Everything required is filled in. Publish when you're ready.</p>
              )}
            </CardContent>
          </Card>
        );
      })()}

      {event.exhibition && (
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="pt-6 text-sm">
            <p className="font-medium">Exhibition capabilities are enabled for this event.</p>
            <p className="mt-1 text-muted-foreground">Operational exhibition tools remain available through the compatibility workspace while the Universal Event workspace becomes the primary event entry point.</p>
            <Button asChild variant="link" className="px-0">
              <Link to={`/organizer/exhibitions/${event.exhibition.id}`}>Open exhibition tools</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Card><CardContent className="pt-6"><div className="flex gap-3"><Calendar className="h-5 w-5 text-primary" /><div><p className="font-medium">Dates</p><p className="text-sm text-muted-foreground">{event.startDate ? new Date(event.startDate).toLocaleDateString() : "TBA"}{event.endDate ? ` – ${new Date(event.endDate).toLocaleDateString()}` : ""}</p></div></div></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="flex gap-3"><MapPin className="h-5 w-5 text-primary" /><div><p className="font-medium">Location</p><p className="text-sm text-muted-foreground">{[event.venue, event.city].filter(Boolean).join(", ") || "TBA"}</p></div></div></CardContent></Card>
        <Card><CardContent className="pt-6"><div className="flex gap-3"><Users className="h-5 w-5 text-primary" /><div><p className="font-medium">Participants</p><p className="text-sm text-muted-foreground">Use the participant workspace for event people.</p></div></div></CardContent></Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Enabled modules</CardTitle></CardHeader>
        <CardContent>
          {event.archivedAt ? <p className="text-sm text-muted-foreground">Module access is unavailable while this event is archived.</p> :
            modulesQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading modules...</p> :
            modulesQuery.isError ? <div role="alert" className="space-y-3"><p className="text-sm text-destructive">Could not load event modules.</p><Button variant="outline" onClick={() => modulesQuery.refetch()} disabled={modulesQuery.isFetching}>{modulesQuery.isFetching ? "Retrying..." : "Try again"}</Button></div> :
            enabledModules.length === 0 ? <p className="text-sm text-muted-foreground">No optional modules are enabled yet.</p> :
            <div className="flex flex-wrap gap-2">{enabledModules.map((module) => <Badge key={module.moduleType} variant="secondary">{MODULE_LABELS[module.moduleType] ?? module.moduleType}</Badge>)}</div>}
        </CardContent>
      </Card>

      {!event.archivedAt && <div className="flex flex-wrap gap-3">
        {canUpdate && event.status !== "PUBLISHED" && event.status !== "CANCELLED" && event.status !== "COMPLETED" && (
          <Button onClick={() => publishEvent.mutate(event.id, { onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to publish event") })} disabled={publishEvent.isPending || (event.status === "DRAFT" && getPublishGaps(event).length > 0)}>
            {publishEvent.isPending ? "Publishing..." : event.status === "PAUSED" ? "Resume event" : "Publish"}
          </Button>
        )}
        {canManageTickets && enabledModules.some((module) => module.moduleType === "TICKETING") &&
          <Button asChild variant={event.status === "PUBLISHED" ? "default" : "outline"}><Link to={`/organizer/events/${event.id}/tickets`}>Manage tickets</Link></Button>}
        {enabledModules.some((module) => module.moduleType === "REGISTRATION") &&
          <Button asChild variant="outline"><Link to={`/event/${event.id}/register`}>Preview registration</Link></Button>}
        {enabledModules.some((module) => module.moduleType === "TICKETING") &&
          <Button asChild variant="outline"><Link to={`/event/${event.id}/tickets`}>Preview ticketing</Link></Button>}
        {participantsEnabled && <Button asChild variant="outline"><Link to={`/organizer/events/${event.id}/participants`}>Manage participants</Link></Button>}
        {/* Lifecycle changes are rare and consequential, so they sit in a menu, not as a row of buttons.
            Allowed transitions mirror ALLOWED_EVENT_STATUS_TRANSITIONS in server/src/routes/events.ts. */}
        {canUpdate && (event.status === "PUBLISHED" || event.status === "PAUSED") && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={updateEvent.isPending}>More actions <ChevronDown className="ml-2 h-4 w-4" aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {event.status === "PUBLISHED" && <DropdownMenuItem onSelect={() => void changeLifecycle("PAUSED")}>Pause event</DropdownMenuItem>}
              {event.status === "PUBLISHED" && <DropdownMenuItem onSelect={() => void changeLifecycle("COMPLETED")}>Mark as completed</DropdownMenuItem>}
              {event.status === "PUBLISHED" && <DropdownMenuSeparator />}
              <DropdownMenuItem className="text-destructive-ink focus:text-destructive-ink" onSelect={() => void changeLifecycle("CANCELLED")}>Cancel event…</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>}
      {event.archivedAt && (
        <Card className="border-destructive/40">
          <CardContent className="pt-6 text-sm text-muted-foreground">
            This event is archived. Lifecycle controls, module changes, registration, ticketing and participant actions are unavailable until it is restored.
          </CardContent>
        </Card>
      )}
    </div>
  );
}
