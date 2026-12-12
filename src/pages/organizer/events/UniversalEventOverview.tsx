import { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, ChevronDown, ExternalLink, RotateCcw, Trash2 } from "lucide-react";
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
import { EventSeriesManager } from "@/components/organizer/EventSeriesManager";
import SocialShareKit from "@/components/organizer/SocialShareKit";
import EventKpiTiles from "@/components/organizer/events/EventKpiTiles";
import { formatEventRange } from "@/lib/eventKpis";
import UniversalEventWorkspaceNav from "@/components/organizer/events/UniversalEventWorkspaceNav";
import { eventSummaryQueryKey, fetchEventCancellationPreview, fetchEventSummary, useArchiveEvent, useCancelEvent, useEvent, useEventModules, usePublishEvent, useRestoreEvent, useUpdateEvent, type EventCancellationPreview, type EventStatus, type EventSummary } from "@/hooks/useEvents";
import EventCancellationStatus from "@/components/organizer/events/EventCancellationStatus";

import { getPublishGaps, isDraft } from "@/lib/eventDrafts";
import { getEventChecklist } from "@/lib/publishChecklist";
import { PublishChecklist } from "@/components/organizer/PublishChecklist";
import { formatPlace } from "@/lib/place";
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
  // Cancelling refunds money, so the server also requires payment:manage (owner/admin).
  const canCancel = canUpdate && hasOrganizerPermission(user?.roles, "payment:manage");
  const { data: event, isLoading, isError, refetch } = useEvent(id);
  const modulesQuery = useEventModules(id);

  const publishEvent = usePublishEvent();
  // Opened right after a first publish, so the organizer can spread the word straight away.
  // Publishing from the exhibition screens lands here with the share links asked for.
  const arrivedPublished = Boolean((useLocation().state as { justPublished?: boolean } | null)?.justPublished);
  const [shareOpen, setShareOpen] = useState(arrivedPublished);
  const [justPublished, setJustPublished] = useState(arrivedPublished);
  const updateEvent = useUpdateEvent();
  const archiveEvent = useArchiveEvent();
  const restoreEvent = useRestoreEvent();
  const cancelEvent = useCancelEvent();
  const confirm = useConfirm();
  const queryClient = useQueryClient();

  const changeLifecycle = async (status: LifecycleTarget) => {
    if (!event) return;
    const labels = { PAUSED: "pause", COMPLETED: "complete", CANCELLED: "cancel" };
    // Load fresh counts so the dialog states who is affected; never block the action on them.
    let summary: EventSummary | null = null;
    let preview: EventCancellationPreview | null = null;
    try {
      if (status === "CANCELLED") {
        preview = await queryClient.fetchQuery({ queryKey: ["event", event.id, "cancellation-preview"], queryFn: () => fetchEventCancellationPreview(event.id), staleTime: 0 });
      } else {
        summary = await queryClient.fetchQuery({ queryKey: eventSummaryQueryKey(event.id), queryFn: () => fetchEventSummary(event.id), staleTime: 0 });
      }
    } catch {
      summary = null;
      preview = null;
    }
    const copy = lifecycleConfirmCopy(status, event.title, summary, preview);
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
    if (status === "CANCELLED") {
      cancelEvent.mutate({ id: event.id }, {
        onSuccess: () => {
          toast.success("Event cancelled. Refunds and messages are on their way.");
          queryClient.invalidateQueries({ queryKey: eventSummaryQueryKey(event.id) });
        },
        onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to cancel event"),
      });
      return;
    }
    updateEvent.mutate({ id: event.id, data: { status } }, {
      onSuccess: () => {
        toast.success(status === "PAUSED" ? "Event paused" : "Event marked as completed");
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="ghost" size="icon" asChild>
          <Link to="/organizer/events" aria-label="Back to events"><ArrowLeft className="h-5 w-5" /></Link>
        </Button>
        {/* On a phone the actions wrap below, so the title and dates keep the full width. */}
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-page-title truncate">{event.title}</h1>
            <Badge variant="secondary">{EVENT_TYPE_LABELS[event.eventType] ?? event.eventType}</Badge>
            <StatusBadge status={STATUS_BADGE[event.status]?.status ?? "inactive"} label={STATUS_BADGE[event.status]?.label ?? event.status} />
            {event.archivedAt && <Badge variant="destructive">Archived</Badge>}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{formatEventRange(event.startDate, event.endDate)}{[event.venue, event.city].filter(Boolean).length ? ` · ${formatPlace(event.venue, event.city)}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!event.archivedAt && event.status === "PUBLISHED" && event.visibility === "public" && <SocialShareKit event={{ id: event.id, title: event.title, description: event.description, startDate: event.startDate, endDate: event.endDate, startTime: event.startTime, venue: event.venue, city: event.city, coverImageUrl: event.coverImageUrl, category: event.category?.name ?? null, online: event.attendanceMode === "ONLINE" }} />}
          {!event.archivedAt && event.status !== "DRAFT" && <ShareEventLinks eventId={event.id} exhibitionId={event.exhibition?.id ?? null} title={event.title} open={shareOpen} onOpenChange={(next) => { setShareOpen(next); if (!next) setJustPublished(false); }} justPublished={justPublished} />}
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

      {isDraft(event) && !event.exhibition && <PublishChecklist items={getEventChecklist(event)} canEdit={canUpdate} />}

      {event.status === "CANCELLED" && <EventCancellationStatus eventId={event.id} canRetry={canCancel} />}

      {!event.archivedAt && <EventKpiTiles eventId={event.id} />}

      {!event.archivedAt && <EventSeriesManager eventId={event.id} title={event.title} exhibition={event.exhibition ?? null} startDate={event.startDate} canUpdate={canUpdate} canCreate={hasOrganizerPermission(user?.roles, "exhibition:create")} />}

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
          <Button onClick={() => publishEvent.mutate(event.id, {
            onSuccess: () => {
              if (event.status === "PAUSED") {
                toast.success("Event resumed");
                return;
              }
              toast.success("Event published. Visitors can now find it.", { action: { label: "View page", onClick: () => window.open(`/event/${event.id}`, "_blank", "noopener") } });
              setJustPublished(true);
              setShareOpen(true);
            },
            onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to publish event"),
          })} disabled={publishEvent.isPending || (event.status === "DRAFT" && getPublishGaps(event).length > 0)}>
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
        {canUpdate && (event.status === "PUBLISHED" || (event.status === "PAUSED" && canCancel)) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" disabled={updateEvent.isPending || cancelEvent.isPending}>More actions <ChevronDown className="ml-2 h-4 w-4" aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {event.status === "PUBLISHED" && <DropdownMenuItem onSelect={() => void changeLifecycle("PAUSED")}>Pause event</DropdownMenuItem>}
              {event.status === "PUBLISHED" && <DropdownMenuItem onSelect={() => void changeLifecycle("COMPLETED")}>Mark as completed</DropdownMenuItem>}
              {event.status === "PUBLISHED" && canCancel && <DropdownMenuSeparator />}
              {canCancel && <DropdownMenuItem className="text-destructive-ink focus:text-destructive-ink" onSelect={() => void changeLifecycle("CANCELLED")}>Cancel event and refund…</DropdownMenuItem>}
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
