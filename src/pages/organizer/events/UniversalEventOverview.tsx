import { useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { Archive, Ban, Check, ExternalLink, Eye, EyeOff, ImageIcon, MoreHorizontal, Pause, Pencil, RotateCcw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useExhibition, useUpdateExhibition } from "@/hooks/exhibitor/useExhibitions";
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
import ExhibitionNextSteps from "@/components/organizer/events/ExhibitionNextSteps";
import EventKpiTiles from "@/components/organizer/events/EventKpiTiles";
import UniversalEventWorkspaceNav from "@/components/organizer/events/UniversalEventWorkspaceNav";
import { EventPageHeader } from "@/components/organizer/events/EventWorkspaceHeader";
import { eventSummaryQueryKey, fetchEventCancellationPreview, fetchEventSummary, useArchiveEvent, useCancelEvent, useEvent, useEventModules, usePublishEvent, useRestoreEvent, useUpdateEvent, type EventCancellationPreview, type EventSummary } from "@/hooks/useEvents";
import EventCancellationStatus from "@/components/organizer/events/EventCancellationStatus";

import { getPublishGaps, isDraft } from "@/lib/eventDrafts";
import { getEventChecklist, type ChecklistItem } from "@/lib/publishChecklist";
import { useFloorPlans } from "@/hooks/organizer/useFloorPlanLayout";
import { useEventTicketTypes } from "@/hooks/useEventTickets";
import { useCanTakePaidOrders } from "@/hooks/useCanTakePaidOrders";
import { PublishChecklist } from "@/components/organizer/PublishChecklist";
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

export default function UniversalEventOverview() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const canUpdate = hasOrganizerPermission(user?.roles, "event:update");
  const canDelete = hasOrganizerPermission(user?.roles, "event:delete");
  // Cancelling refunds money, so the server also requires payment:manage (owner/admin).
  const canCancel = canUpdate && hasOrganizerPermission(user?.roles, "payment:manage");
  const { data: event, isLoading, isError, refetch } = useEvent(id);
  const modulesQuery = useEventModules(id);
  // An exhibition also needs a floor plan before exhibitors can pick a stall on the map; the server does not require one.
  const exhibitionId = event?.exhibition?.id;
  const floorPlans = useFloorPlans(event && isDraft(event) ? exhibitionId : undefined);
  // Paid tickets can't be bought until the organizer can be paid: a recommended checklist item while drafting.
  // An exhibition keeps its own ticket types, so they come with the exhibition.
  const draftTickets = useEventTicketTypes(event?.id, Boolean(event && isDraft(event) && !exhibitionId));
  const draftExhibition = useExhibition(event && isDraft(event) ? exhibitionId : undefined);
  const hasPaidTickets = exhibitionId
    ? (draftExhibition.data?.ticketTypes ?? []).some((ticket) => Number(ticket.price) > 0)
    : (draftTickets.data ?? []).some((ticket) => ticket.status !== "ARCHIVED" && Number(ticket.price) > 0);
  const canTakePaidOrders = useCanTakePaidOrders(event?.organizerId, hasPaidTickets);

  const publishEvent = usePublishEvent();
  // Opened right after a first publish, so the organizer can spread the word straight away.
  // Publishing from the exhibition screens lands here with the share links asked for.
  const arrivedPublished = Boolean((useLocation().state as { justPublished?: boolean } | null)?.justPublished);
  const [postOpen, setPostOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(arrivedPublished);
  const [justPublished, setJustPublished] = useState(arrivedPublished);
  const updateEvent = useUpdateEvent();
  const updateExhibition = useUpdateExhibition();
  const archiveEvent = useArchiveEvent();
  const restoreEvent = useRestoreEvent();
  const cancelEvent = useCancelEvent();
  const confirm = useConfirm();
  const queryClient = useQueryClient();

  // Takes a published exhibition off the site without pausing or cancelling it; it can be published again.
  const unpublishExhibition = async () => {
    if (!event?.exhibition) return;
    const ok = await confirm({
      title: `Unpublish ${event.title}?`,
      description: "Unpublishing hides it from visitors. Existing bookings and tickets are kept.",
      confirmLabel: "Unpublish",
      destructive: true,
    });
    if (!ok) return;
    updateExhibition.mutate({ id: event.exhibition.id, status: "draft" }, {
      onSuccess: () => toast.success("Exhibition unpublished"),
      onError: (error) => toast.error(error instanceof Error ? error.message : "Failed to unpublish"),
    });
  };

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
    const handlers = {
      onSuccess: () => {
        toast.success(status === "PAUSED" ? "Event paused" : "Event marked as completed");
        queryClient.invalidateQueries({ queryKey: eventSummaryQueryKey(event.id) });
      },
      onError: (error: unknown) => toast.error(error instanceof Error ? error.message : `Failed to ${labels[status]} event`),
    };
    // An exhibition owns its event's status, so the event route refuses a status change for it.
    if (event.exhibition) {
      updateExhibition.mutate({ id: event.exhibition.id, status: status === "PAUSED" ? "paused" : "completed" }, handlers);
    } else {
      updateEvent.mutate({ id: event.id, data: { status } }, handlers);
    }
  };

  const checklistItems: ChecklistItem[] = event ? [
    // An exhibition keeps these fields on its Details tab, not on the settings page.
    ...getEventChecklist(event, { hasPaidTickets, canTakePaidOrders }).map((item) => exhibitionId
      ? { ...item, to: item.to.replace(`/organizer/events/${event.id}/edit#`, `/organizer/exhibitions/${exhibitionId}/details#`) }
      : item),
    ...(exhibitionId && floorPlans.data ? [{ key: "floor-plan", label: "Floor plan", done: floorPlans.data.length > 0, required: false, hint: "Lets exhibitors see and pick their stall on a map", to: `/organizer/exhibitions/${exhibitionId}/floor-plan` }] : []),
  ] : [];
  if (isLoading) return <LoadingState label="Loading event..." />;
  if (isError || !event) {
    return <ErrorState title="Event not found" description="This event could not be loaded." onRetry={() => refetch()} />;
  }

  const enabledModules = (modulesQuery.data ?? []).filter((module) => module.enabled);
  const isPublic = !event.archivedAt && event.status === "PUBLISHED" && event.visibility === "public";
  const hasRegistration = enabledModules.some((module) => module.moduleType === "REGISTRATION");
  const hasTicketing = enabledModules.some((module) => module.moduleType === "TICKETING");
  const canPublish = canUpdate && !event.archivedAt && event.status !== "PUBLISHED" && event.status !== "CANCELLED" && event.status !== "COMPLETED";
  const canCancelNow = canCancel && (event.status === "PUBLISHED" || event.status === "PAUSED");
  const hasMenu = !event.archivedAt && (canUpdate || canDelete || canCancelNow);

  const publish = () => publishEvent.mutate(event.id, {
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
  });

  const archive = async () => {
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
  };

  return (
    <div className="space-y-6">
      <EventPageHeader
        event={event}
        actions={<>
          {isPublic && <Button asChild variant="outline">
            <a href={`/event/${event.id}`} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" aria-hidden="true" /><span className="max-sm:sr-only">View page</span></a>
          </Button>}
          {!event.archivedAt && event.status !== "DRAFT" && <ShareEventLinks canEmbed={canUpdate && isPublic} eventId={event.id} exhibitionId={event.exhibition?.id ?? null} exhibitorsEnabled={(modulesQuery.data ?? []).some((module) => module.enabled && module.moduleType === "EXHIBITORS")} title={event.title} open={shareOpen} onOpenChange={(next) => { setShareOpen(next); if (!next) setJustPublished(false); }} justPublished={justPublished} />}
          {canUpdate && !event.archivedAt && <Button asChild variant="outline">
            <Link to={event.exhibition ? `/organizer/exhibitions/${event.exhibition.id}/details` : `/organizer/events/${event.id}/edit`}><Pencil className="h-4 w-4" aria-hidden="true" />Edit event</Link>
          </Button>}
          {canPublish && (
            <Button onClick={publish} disabled={publishEvent.isPending || (event.status === "DRAFT" && getPublishGaps(event).length > 0)}>
              {publishEvent.isPending ? "Publishing..." : event.status === "PAUSED" ? "Resume event" : "Publish"}
            </Button>
          )}
          {/* Everything used now and then sits in one menu, so the few everyday buttons are easy to find and
              nobody archives or cancels an event by a slip. Allowed status changes mirror
              ALLOWED_EVENT_STATUS_TRANSITIONS in server/src/routes/events.ts. */}
          {hasMenu && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="More actions" disabled={updateEvent.isPending || cancelEvent.isPending || archiveEvent.isPending}><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                {isPublic && <DropdownMenuItem onSelect={() => setPostOpen(true)}><ImageIcon className="mr-2 h-4 w-4" aria-hidden="true" />Make a social post</DropdownMenuItem>}
                {hasRegistration && <DropdownMenuItem asChild><Link to={`/event/${event.id}/register`}><Eye className="mr-2 h-4 w-4" aria-hidden="true" />Preview registration</Link></DropdownMenuItem>}
                {hasTicketing && <DropdownMenuItem asChild><Link to={`/event/${event.id}/tickets`}><Eye className="mr-2 h-4 w-4" aria-hidden="true" />Preview ticketing</Link></DropdownMenuItem>}
                {canUpdate && event.status === "PUBLISHED" && <>
                  {(isPublic || hasRegistration || hasTicketing) && <DropdownMenuSeparator />}
                  {event.exhibition && hasOrganizerPermission(user?.roles, "exhibition:update") && <DropdownMenuItem onSelect={() => void unpublishExhibition()}><EyeOff className="mr-2 h-4 w-4" aria-hidden="true" />Unpublish</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={() => void changeLifecycle("PAUSED")}><Pause className="mr-2 h-4 w-4" aria-hidden="true" />Pause event</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void changeLifecycle("COMPLETED")}><Check className="mr-2 h-4 w-4" aria-hidden="true" />Mark as completed</DropdownMenuItem>
                </>}
                {(canDelete || canCancelNow) && <>
                  <DropdownMenuSeparator />
                  {canDelete && <DropdownMenuItem onSelect={() => void archive()}><Archive className="mr-2 h-4 w-4" aria-hidden="true" />Archive</DropdownMenuItem>}
                  {canCancelNow && <DropdownMenuItem className="text-destructive-ink focus:text-destructive-ink" onSelect={() => void changeLifecycle("CANCELLED")}><Ban className="mr-2 h-4 w-4" aria-hidden="true" />Cancel event and refund…</DropdownMenuItem>}
                </>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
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
          }} disabled={restoreEvent.isPending}><RotateCcw className="h-4 w-4" aria-hidden="true" />Restore</Button>}
        </>}
      />

      <UniversalEventWorkspaceNav eventId={event.id} />
      {isPublic && <SocialShareKit open={postOpen} onOpenChange={setPostOpen} event={{ id: event.id, title: event.title, description: event.description, startDate: event.startDate, endDate: event.endDate, startTime: event.startTime, venue: event.venue, city: event.city, coverImageUrl: event.coverImageUrl, category: event.category?.name ?? null, online: event.attendanceMode === "ONLINE" }} />}

      {isDraft(event) && <PublishChecklist items={checklistItems} canEdit={canUpdate} />}

      {event.status === "CANCELLED" && <EventCancellationStatus eventId={event.id} canRetry={canCancel} />}

      {!event.archivedAt && exhibitionId && event.status !== "CANCELLED" && event.status !== "COMPLETED" && <ExhibitionNextSteps exhibitionId={exhibitionId} draft={isDraft(event)} />}

      {!event.archivedAt && <EventKpiTiles eventId={event.id} exhibitionId={exhibitionId} />}

      {!event.exhibition && (
        <Card>
          <CardHeader><CardTitle>Features turned on</CardTitle></CardHeader>
          <CardContent>
            {event.archivedAt ? <p className="text-sm text-muted-foreground">Features are unavailable while this event is archived.</p> :
              modulesQuery.isLoading ? <p className="text-sm text-muted-foreground">Loading features...</p> :
              modulesQuery.isError ? <div role="alert" className="space-y-3"><p className="text-sm text-destructive">Could not load event features.</p><Button variant="outline" onClick={() => modulesQuery.refetch()} disabled={modulesQuery.isFetching}>{modulesQuery.isFetching ? "Retrying..." : "Try again"}</Button></div> :
              enabledModules.length === 0 ? <p className="text-sm text-muted-foreground">No optional features are turned on yet.</p> :
              <div className="flex flex-wrap gap-2">{enabledModules.map((module) => <Badge key={module.moduleType} variant="secondary">{MODULE_LABELS[module.moduleType] ?? module.moduleType}</Badge>)}</div>}
          </CardContent>
        </Card>
      )}

      {!event.archivedAt && <EventSeriesManager eventId={event.id} title={event.title} exhibition={event.exhibition ?? null} startDate={event.startDate} canUpdate={canUpdate} canCreate={hasOrganizerPermission(user?.roles, event.exhibition ? "exhibition:create" : "event:create")} />}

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
