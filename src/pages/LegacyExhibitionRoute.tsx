import { lazy, Suspense } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { LoadingState } from "@/components/ui/loading-state";
import { usePublicExhibition } from "@/hooks/usePublicExhibitions";
import { getPublicEventPath } from "@/lib/publicUrls";

// The old standalone page. Only a record that has no Event behind it (or an id that is really an event's) still needs it.
const ExhibitionDetail = lazy(() => import("./ExhibitionDetail"));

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
    const params = new URLSearchParams(location.search);
    if (location.pathname.replace(/\/+$/, "").endsWith("/exhibit")) params.set("exhibit", "1");
    const query = params.toString();
    return <Navigate to={`${getPublicEventPath(exhibition.eventId)}${query ? `?${query}` : ""}${location.hash}`} replace />;
  }

  return (
    <Suspense fallback={<Shell />}>
      <ExhibitionDetail />
    </Suspense>
  );
}
