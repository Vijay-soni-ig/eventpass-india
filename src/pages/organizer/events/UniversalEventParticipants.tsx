import { useParams } from "react-router-dom";
import { PageHeader } from "@/components/ui/page-header";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { useEvent } from "@/hooks/useEvents";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import Participants from "@/pages/organizer/exhibitions/workspace/Participants";
import UniversalEventWorkspaceNav from "@/components/organizer/events/UniversalEventWorkspaceNav";

export default function UniversalEventParticipants() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { data: event, isLoading, isError, refetch } = useEvent(id);
  const canEdit = hasOrganizerPermission(user?.roles, "event:update");

  if (isLoading) return <LoadingState label="Loading event participants..." />;
  if (isError || !event) {
    return (
      <ErrorState
        title="Event not found"
        description="This event could not be loaded or you do not have access to it."
        onRetry={() => refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <UniversalEventWorkspaceNav eventId={event.id} />
      <PageHeader title={<>{event.title} · Participants</>} description="Manage speakers, sponsors, vendors, partners, staff, and custom participants for this event." />
      <Participants eventId={event.id} canEdit={canEdit} />
    </div>
  );
}
