import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { EventListCard } from "@/components/events/EventListCard";
import { AccountPageHeading, VisitorAccountLayout } from "@/components/account/VisitorAccountLayout";
import { useMyInterestedEvents } from "@/hooks/useEventInterest";

function hasEnded(startDate: string | null, endDate: string | null): boolean {
  const last = endDate ?? startDate;
  if (!last) return false;
  const today = new Date().toISOString().slice(0, 10);
  return last.slice(0, 10) < today;
}

/** Events the visitor marked "I'm interested" in, newest first. */
export default function InterestedEvents() {
  const [page, setPage] = useState(1);
  const query = useMyInterestedEvents(page);
  const data = query.data;
  return (
    <VisitorAccountLayout>
      <AccountPageHeading title="Interested" description="Events you've said you're interested in. Others see only how many people are." />
      {query.isError ? (
        <ErrorState title="Couldn't load your list" description="Please try again." onRetry={() => query.refetch()} />
      ) : query.isLoading ? (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-72 w-full rounded-2xl" />)}</div>
      ) : !data || data.items.length === 0 ? (
        <EmptyState icon={Star} title="Nothing here yet" description="Tap “I'm interested” on any event to keep it here and show others it's worth a look." action={<Button asChild><Link to="/events">Explore events</Link></Button>} />
      ) : (
        <>
          <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {data.items.map(({ id, event }) => <EventListCard key={id} event={event} ended={hasEnded(event.startDate, event.endDate)} />)}
          </ul>
          {data.total > data.pageSize && (
            <div className="mt-8 flex items-center justify-center gap-3">
              <Button variant="outline" size="sm" className="gap-1" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}><ChevronLeft className="h-4 w-4" aria-hidden="true" />Previous</Button>
              <span className="text-sm text-muted-foreground">Page {data.page} of {Math.ceil(data.total / data.pageSize)}</span>
              <Button variant="outline" size="sm" className="gap-1" onClick={() => setPage((p) => p + 1)} disabled={page * data.pageSize >= data.total}>Next<ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
            </div>
          )}
        </>
      )}
    </VisitorAccountLayout>
  );
}
