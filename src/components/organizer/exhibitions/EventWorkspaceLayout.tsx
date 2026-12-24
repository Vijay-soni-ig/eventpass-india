import { useState } from "react";
import { Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EventPageHeader, EventWorkspaceHeader } from "@/components/organizer/events/EventWorkspaceHeader";
import { Badge } from "@/components/ui/badge";
import { EventWorkspaceNav, type EventWorkspaceSection } from "./EventWorkspaceNav";
import { useExhibition, useUpdateExhibition } from "@/hooks/exhibitor/useExhibitions";
import { useEvent } from "@/hooks/useEvents";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { toast } from "sonner";
import { PublishDialog } from "./PublishDialog";
import type { Exhibition } from "@/types/exhibitor";
import { formatShortDate } from "@/lib/dateFormat";

export interface EventWorkspaceContext {
  exhibition: Exhibition;
  refetchExhibition: () => void;
  canEdit: boolean;
  canManageTickets: boolean;
  canManageStalls: boolean;
  canManageApplications: boolean;
  canViewBookings: boolean;
  canManageParticipants: boolean;
  /** The exhibition was just published here: Overview opens its share links. */
  justPublished: boolean;
  clearJustPublished: () => void;
}

const SECTION_LABELS: Record<EventWorkspaceSection, string> = {
  overview: "Overview",
  details: "Details",
  content: "Page content",
  applications: "Applications",
  "floor-plan": "Floor plan",
  stalls: "Stall list",
  exhibitors: "Exhibitors",
  participants: "People",
  tickets: "Tickets",
  attendees: "Attendees",
};

/**
 * Contextual shell for "I am inside this specific exhibition" — fetches the
 * exhibition once and hands it to every nested section via Outlet context,
 * instead of each section re-fetching it (matches the single
 * `useExhibition(id)` call the old single-page ExhibitionEdit made).
 */
export default function EventWorkspaceLayout() {
  const { id } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const canEdit = hasOrganizerPermission(user?.roles, "exhibition:update");
  const canManageTickets = hasOrganizerPermission(user?.roles, "ticketType:manage");
  const canManageStalls = hasOrganizerPermission(user?.roles, "stall:manage");
  const canManageApplications = hasOrganizerPermission(user?.roles, "exhibitionExhibitor:manage");
  const canViewApplications = hasOrganizerPermission(user?.roles, "exhibitionExhibitor:view");
  const canViewBookings = hasOrganizerPermission(user?.roles, "booking:view");
  const canManageParticipants = hasOrganizerPermission(user?.roles, "exhibition:update");

  const { data: exhibition, isLoading, isError, refetch } = useExhibition(id);
  const updateExhibition = useUpdateExhibition();
  const { data: linkedEvent } = useEvent(exhibition?.eventId ?? undefined);
  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [justPublished, setJustPublished] = useState(false);
  const navigate = useNavigate();

  if (isLoading) return <LoadingState label="Loading exhibition..." />;

  if (isError || !exhibition) {
    return (
      <ErrorState
        title="Exhibition not found"
        description="This exhibition doesn't exist or you don't have access to it."
        onRetry={() => refetch()}
      />
    );
  }

  // Exhibitions linked to an Event belong to that event's hub (UX review P1 #7).
  const eventHub = exhibition.eventId ? `/organizer/events/${exhibition.eventId}` : null;
  const currentSection = (location.pathname.split("/").pop() as EventWorkspaceSection) || "overview";
  const pageLabel = SECTION_LABELS[currentSection] ?? "Overview";

  const handlePublishToggle = () => {
    const nextStatus = exhibition.status === "live" ? "draft" : "live";
    updateExhibition.mutate(
      { id: exhibition.id, status: nextStatus },
      {
        onSuccess: () => {
          setPublishDialogOpen(false);
          toast.success(nextStatus === "live" ? "Exhibition published" : "Exhibition unpublished");
          // Straight after going live, offer the share links (they live on Overview).
          if (nextStatus === "live" && exhibition.eventId) {
            setJustPublished(true);
            // The event's Overview is the one overview: it opens the share links after a publish.
            navigate(`/organizer/events/${exhibition.eventId}`, { state: { justPublished: true } });
          }
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Failed to update status"),
      }
    );
  };

  const context: EventWorkspaceContext = {
    exhibition,
    refetchExhibition: refetch,
    canEdit,
    canManageTickets,
    canManageStalls,
    canManageApplications,
    canViewBookings,
    canManageParticipants,
    justPublished,
    clearJustPublished: () => setJustPublished(false),
  };

  return (
    <div className="space-y-6 animate-slide-up">
      {/* With an event, the header is the event's own, the same on every tab; publish and unpublish are on Overview. */}
      {linkedEvent ? (
        <EventPageHeader event={linkedEvent} section={pageLabel} />
      ) : (
        <>
          <EventWorkspaceHeader
            title={exhibition.name}
            badges={
              <>
                <Badge variant="secondary">Exhibition</Badge>
                <StatusBadge status={exhibition.status} label={eventHub && exhibition.status === "live" ? "Published" : undefined} />
              </>
            }
            place={[exhibition.venue, exhibition.city].filter(Boolean).join(", ") || "No venue set"}
            dates={exhibition.startDate && exhibition.endDate ? `${formatShortDate(exhibition.startDate)} - ${formatShortDate(exhibition.endDate)}` : null}
            backTo={eventHub ?? "/organizer/exhibitions"}
            backLabel={eventHub ? "Back to event overview" : "Back to exhibitions"}
            crumbs={{
              items: eventHub ? [{ label: "Events", to: "/organizer/events" }, { label: exhibition.name, to: eventHub }] : [{ label: "Exhibitions", to: "/organizer/exhibitions" }],
              page: pageLabel,
            }}
            actions={
              canEdit && (exhibition.status === "live" || exhibition.status === "draft") ? (
                <Button
                  variant={exhibition.status === "live" ? "outline" : "default"}
                  onClick={() => setPublishDialogOpen(true)}
                  disabled={updateExhibition.isPending}
                >
                  {exhibition.status === "live" ? "Unpublish" : "Publish"}
                </Button>
              ) : undefined
            }
          />

          <PublishDialog
            open={publishDialogOpen}
            onOpenChange={setPublishDialogOpen}
            exhibition={exhibition}
            mode={exhibition.status === "live" ? "unpublish" : "publish"}
            pending={updateExhibition.isPending}
            onConfirm={handlePublishToggle}
          />
        </>
      )}

      <EventWorkspaceNav
        exhibitionId={exhibition.id}
        eventId={exhibition.eventId}
        canViewApplications={canViewApplications}
        canManageStalls={canManageStalls}
        canManageTickets={canManageTickets}
        canViewBookings={canViewBookings}
        canManageParticipants={canManageParticipants}
      />

      <Outlet context={context} />
    </div>
  );
}
