import { useOutletContext } from "react-router-dom";
import OrganizerExhibitors from "@/pages/organizer/exhibitors/Exhibitors";
import { ExpoPassCard } from "@/components/organizer/exhibitions/ExpoPassCard";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { BoothDesignReview } from "@/components/organizer/exhibitions/BoothDesignReview";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";

export default function Exhibitors() {
  const { exhibition, canManageApplications } = useOutletContext<EventWorkspaceContext>();
  const { user } = useAuth();
  return (
    <div className="space-y-6">
      <BoothDesignReview exhibitionId={exhibition.id} canManage={canManageApplications} />
      {exhibition.eventId && <ExpoPassCard eventId={exhibition.eventId} canEdit={hasOrganizerPermission(user?.roles, "event:update")} />}
      <OrganizerExhibitors exhibitionId={exhibition.id} />
    </div>
  );
}
