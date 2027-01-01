import { useState } from "react";
import { Link } from "react-router-dom";
import { Bookmark, BookmarkX, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { AccountPageHeading, VisitorAccountLayout } from "@/components/account/VisitorAccountLayout";
import { EventGridSkeleton } from "@/components/events/EventGridSkeleton";
import { ACCOUNT_EVENT_GRID } from "@/components/events/EventTile";
import { HomeEventCard } from "@/components/home/HomeEventCard";
import { useAuth } from "@/hooks/useAuth";
import { useSavedExhibitionsList, useSaveExhibition } from "@/hooks/useSavedExhibitions";
import { localDateString } from "@/lib/eventDateFilters";
import type { Exhibition } from "@/types/exhibitor";

/** A saved event that is no longer public: all that can be done is to take it off the list. */
function GoneEvent({ id }: { id: string }) {
  const { user } = useAuth();
  const { unsave } = useSaveExhibition(id, user?.id);
  return (
    <li>
      <Card className="flex h-full flex-col items-start justify-between gap-4 rounded-2xl p-4">
        <p className="text-sm text-muted-foreground">This event is no longer available.</p>
        <Button variant="ghost" size="sm" className="gap-2 text-destructive-ink" onClick={() => unsave.mutate()} disabled={unsave.isPending} aria-label="Remove event from saved events">
          <BookmarkX className="h-4 w-4" aria-hidden="true" />
          Remove
        </Button>
      </Card>
    </li>
  );
}

function isOver({ status, startDate, endDate }: Partial<Exhibition>): boolean {
  const last = (endDate ?? startDate)?.slice(0, 10);
  return status === "completed" || (!!last && last < localDateString(new Date()));
}

const Dashboard = () => {
  const [savedPage, setSavedPage] = useState(1);
  const { data: savedData, isLoading: savedLoading } = useSavedExhibitionsList(savedPage);

  return (
    <VisitorAccountLayout badges={{ "/saved-events": savedData?.total }}>
      <AccountPageHeading title="Saved events" description="Events you've bookmarked to come back to later" />
      {savedLoading ? (
        <EventGridSkeleton count={4} className={ACCOUNT_EVENT_GRID} />
      ) : !savedData || savedData.items.length === 0 ? (
        <EmptyState
          icon={Bookmark}
          title="No saved events yet"
          description="Use the bookmark on the events picked for you to save them here. On an event's own page, choose I'm interested."
          action={<Button asChild><Link to="/events">Explore events</Link></Button>}
        />
      ) : (
        <>
          <ul className={ACCOUNT_EVENT_GRID}>
            {savedData.items.map((entry) => entry.available
              ? <HomeEventCard key={entry.id} layout="grid" event={entry.exhibition as Exhibition} ended={isOver(entry.exhibition)} />
              : <GoneEvent key={entry.id} id={entry.exhibition.id} />)}
          </ul>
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
