import { useOutletContext } from "react-router-dom";
import OrganizerExhibitors from "@/pages/organizer/exhibitors/Exhibitors";
import { BoothDesignReview } from "@/components/organizer/exhibitions/BoothDesignReview";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";

export default function Exhibitors() {
  const { exhibition, canManageApplications } = useOutletContext<EventWorkspaceContext>();
  return (
    <div className="space-y-6">
      <BoothDesignReview exhibitionId={exhibition.id} canManage={canManageApplications} />
      <OrganizerExhibitors exhibitionId={exhibition.id} />
    </div>
  );
}
