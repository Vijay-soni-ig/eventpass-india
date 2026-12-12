import { useState } from "react";
import { Link, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, MapPin, Calendar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { DashboardBreadcrumb } from "@/components/dashboard/DashboardBreadcrumb";
import { EventWorkspaceNav, type EventWorkspaceSection } from "./EventWorkspaceNav";
import { useExhibition, useUpdateExhibition } from "@/hooks/exhibitor/useExhibitions";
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
  content: "Content",
  applications: "Applications",
  "floor-plan": "Floor Plan",
  participants: "Participants",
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
      <DashboardBreadcrumb
        items={eventHub ? [{ label: "Events", to: "/organizer/events" }, { label: exhibition.name, to: eventHub }] : [{ label: "Exhibitions", to: "/organizer/exhibitions" }]}
        page={pageLabel === "Overview" ? exhibition.name : `${exhibition.name} / ${pageLabel}`}
      />

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-2 sm:items-center sm:gap-4 min-w-0">
          <Button variant="ghost" size="icon" className="shrink-0" asChild>
            <Link to={eventHub ?? "/organizer/exhibitions"} aria-label={eventHub ? "Back to event overview" : "Back to exhibitions"}>
              <ArrowLeft className="w-5 h-5" />
            </Link>
          </Button>
          <div className="min-w-0">
            <div className="flex items-center gap-3">
              <h1 className="text-xl sm:text-2xl font-semibold break-words sm:truncate">{exhibition.name}</h1>
              <StatusBadge status={exhibition.status} label={eventHub && exhibition.status === "live" ? "Published" : undefined} />
            </div>
            <div className="flex flex-wrap items-center gap-4 text-sm text-muted-foreground mt-1">
              <span className="flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5" />
                {exhibition.venue || "No venue set"}, {exhibition.city || "—"}
              </span>
              {exhibition.startDate && exhibition.endDate && (
                <span className="flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" />
                  {formatShortDate(exhibition.startDate)} -{" "}
                  {formatShortDate(exhibition.endDate)}
                </span>
              )}
            </div>
          </div>
        </div>
        {canEdit && (exhibition.status === "live" || exhibition.status === "draft") && (
          <Button
            variant={exhibition.status === "live" ? "outline" : "default"}
            onClick={() => setPublishDialogOpen(true)}
            disabled={updateExhibition.isPending}
            className="shrink-0"
          >
            {exhibition.status === "live" ? "Unpublish" : "Publish"}
          </Button>
        )}
      </div>

      <PublishDialog
        open={publishDialogOpen}
        onOpenChange={setPublishDialogOpen}
        exhibition={exhibition}
        mode={exhibition.status === "live" ? "unpublish" : "publish"}
        pending={updateExhibition.isPending}
        onConfirm={handlePublishToggle}
      />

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
