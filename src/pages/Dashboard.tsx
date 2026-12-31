import { useState } from "react";
import { Link } from "react-router-dom";
import { Calendar, MapPin, Bookmark, BookmarkX, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { AccountPageHeading, VisitorAccountLayout } from "@/components/account/VisitorAccountLayout";
import { useSavedExhibitionsList, useSaveExhibition, type SavedExhibitionEntry } from "@/hooks/useSavedExhibitions";
import { getPublicDetailPath } from "@/lib/publicUrls";
import { formatPlace } from "@/lib/place";

// Phase 23.3 — one card per saved event. A dedicated component (not inlined
// in the .map) so its own useSaveExhibition (for the Remove action) is a
// proper per-item hook call, not one hidden inside a loop body.
function SavedEventCard({ entry }: { entry: SavedExhibitionEntry }) {
  const { unsave } = useSaveExhibition(entry.exhibition.id);
  const formatDate = (dateString?: string | null) => {
    if (!dateString) return "TBA";
    return new Date(dateString).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  };

  if (!entry.available) {
    return (
      <Card className="p-4 flex items-center justify-between gap-4 opacity-75">
        <p className="text-sm text-muted-foreground">This event is no longer available.</p>
        <Button
          variant="ghost"
          size="sm"
          className="gap-2 text-destructive shrink-0"
          onClick={() => unsave.mutate()}
          disabled={unsave.isPending}
          aria-label="Remove event from saved events"
        >
          <BookmarkX className="w-4 h-4" />
          Remove
        </Button>
      </Card>
    );
  }

  const exhibition = entry.exhibition;
  const isCompleted = exhibition.status === "completed";
  const ticketTypes = exhibition.ticketTypes ?? [];
  const anyAvailable = ticketTypes.length === 0 ? true : ticketTypes.some((t) => (t.remaining ?? t.quantity) > 0);

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col sm:flex-row">
        {exhibition.coverImageUrl && (
          <div className="sm:w-1/4 shrink-0">
            <img src={exhibition.coverImageUrl} alt={exhibition.name} className="w-full h-40 sm:h-full object-cover" />
          </div>
        )}
        <CardContent className="flex-1 p-5">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            {isCompleted ? (
              <Badge variant="secondary">Completed</Badge>
            ) : !anyAvailable ? (
              <Badge variant="destructive">Sold Out</Badge>
            ) : (
              <Badge variant="success">Available</Badge>
            )}
          </div>
          <h3 className="font-display text-lg mb-1">{exhibition.name}</h3>
          {exhibition.organizer && (
            <p className="text-sm text-muted-foreground mb-2">by {exhibition.organizer.name}</p>
          )}
          <div className="space-y-1 text-sm text-muted-foreground mb-4">
            <p className="flex items-center gap-2">
              <Calendar className="w-4 h-4" />
              {formatDate(exhibition.startDate)}
            </p>
            {(exhibition.venue || exhibition.city) && (
              <p className="flex items-center gap-2">
                <MapPin className="w-4 h-4" />
                {formatPlace(exhibition.venue, exhibition.city)}
              </p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Button asChild size="sm">
              <Link to={getPublicDetailPath({ id: exhibition.id, eventId: exhibition.eventId })}>Open event</Link>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="gap-2 text-destructive"
              onClick={() => unsave.mutate()}
              disabled={unsave.isPending}
              aria-label="Remove event from saved events"
            >
              <BookmarkX className="w-4 h-4" />
              Remove
            </Button>
          </div>
        </CardContent>
      </div>
    </Card>
  );
}

const Dashboard = () => {
  const [savedPage, setSavedPage] = useState(1);
  const { data: savedData, isLoading: savedLoading } = useSavedExhibitionsList(savedPage);

  return (
    <VisitorAccountLayout badges={{ "/saved-events": savedData?.total }}>
      <AccountPageHeading title="Saved events" description="Events you've bookmarked to come back to later" />
      {savedLoading ? (
        <Card className="p-12 text-center text-muted-foreground">Loading your saved events...</Card>
      ) : !savedData || savedData.items.length === 0 ? (
        <EmptyState
          icon={Bookmark}
          title="No saved events yet"
          description="Use the bookmark on the events picked for you to save them here. On an event's own page, choose I'm interested."
          action={<Button asChild><Link to="/events">Explore events</Link></Button>}
        />
      ) : (
        <>
          <div className="space-y-4">
            {savedData.items.map((entry) => (
              <SavedEventCard key={entry.id} entry={entry} />
            ))}
          </div>
          {savedData.total > savedData.pageSize && (
            <div className="mt-8 flex items-center justify-center gap-3">
              <Button variant="outline" size="sm" className="gap-1" onClick={() => setSavedPage((p) => Math.max(1, p - 1))} disabled={savedPage <= 1}>
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Previous
              </Button>
              <span className="text-sm text-muted-foreground">Page {savedData.page} of {Math.ceil(savedData.total / savedData.pageSize)}</span>
              <Button variant="outline" size="sm" className="gap-1" onClick={() => setSavedPage((p) => p + 1)} disabled={savedPage * savedData.pageSize >= savedData.total}>
                Next
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          )}
        </>
      )}
    </VisitorAccountLayout>
  );
};

export default Dashboard;
