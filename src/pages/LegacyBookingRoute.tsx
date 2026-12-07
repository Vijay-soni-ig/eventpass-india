import { Navigate, useLocation, useParams } from "react-router-dom";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { LoadingState } from "@/components/ui/loading-state";
import { usePublicExhibition } from "@/hooks/usePublicExhibitions";
import { getPublicEventPath } from "@/lib/publicUrls";

/**
 * /book/:id. There is one ticket checkout, /event/:eventId/tickets, so an old booking link (an exhibition id) forwards
 * to it, keeping the chosen ticket, quantity, visit date and registration. Stock is always reloaded on the checkout,
 * so a stale "remaining" count is dropped.
 */
export default function LegacyBookingRoute() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const { data: exhibition, isLoading } = usePublicExhibition(id);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main><LoadingState label="Loading tickets..." /></main>
        <Footer />
      </div>
    );
  }

  const params = new URLSearchParams(location.search);
  params.delete("remaining");
  const query = params.toString();
  // An id that is not an exhibition may already be an event's id.
  const eventId = exhibition?.eventId ?? id ?? "";
  return <Navigate to={`${getPublicEventPath(eventId)}/tickets${query ? `?${query}` : ""}${location.hash}`} replace />;
}
