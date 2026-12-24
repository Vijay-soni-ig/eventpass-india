import { useOutletContext } from "react-router-dom";
import OrganizerExhibitors from "@/pages/organizer/exhibitors/Exhibitors";
import type { EventWorkspaceContext } from "@/components/organizer/exhibitions/EventWorkspaceLayout";

export default function Exhibitors() {
  const { exhibition } = useOutletContext<EventWorkspaceContext>();
  return <OrganizerExhibitors exhibitionId={exhibition.id} />;
}
