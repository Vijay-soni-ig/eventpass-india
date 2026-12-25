import { Navigate, useLocation, useParams } from "react-router-dom";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { LoadingState } from "@/components/ui/loading-state";
import { usePublicExhibition } from "@/hooks/usePublicExhibitions";
import { getPublicEventPath } from "@/lib/publicUrls";


function Shell() {
  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main>
        <LoadingState label="Loading event..." />
      </main>
      <Footer />
    </div>
  );
}

/**
 * /exhibition/:id and /exhibition/:id/exhibit. There is one event page, /event/:eventId, so an exhibition that belongs
 * to an event forwards to it (keeping any query string such as a ticket or registration, and turning /exhibit into
 * ?exhibit=1 so the page scrolls to the exhibitor box). Old bookmarks, emails and shared links keep working.
 */
export default function LegacyExhibitionRoute() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const { data: exhibition, isLoading } = usePublicExhibition(id);

  if (isLoading) return <Shell />;

  if (exhibition?.eventId) {
    // The old "/exhibit" address is now the event's own exhibit page (stalls and applying).
    const exhibit = location.pathname.replace(/\/+$/, "").endsWith("/exhibit") ? "/exhibit" : "";
    return <Navigate to={`${getPublicEventPath(exhibition.eventId)}${exhibit}${location.search}${location.hash}`} replace />;
  }

  // There is no separate exhibition page any more. An id that is really an event's goes to the event page; anything
  // else ends on the event page's "Event not found" message.
  return <Navigate to={`${getPublicEventPath(id ?? "")}${location.search}${location.hash}`} replace />;
}
