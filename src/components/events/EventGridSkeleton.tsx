import { EVENT_GRID } from "@/components/events/EventTile";
import { Skeleton } from "@/components/ui/skeleton";

export function EventGridSkeleton({ count = 10, className = EVENT_GRID }: { count?: number; className?: string }) {
  return (
    <ul className={className} aria-busy="true" aria-label="Loading events">
      {Array.from({ length: count }).map((_, i) => (
        <li key={i} className="flex overflow-hidden rounded-2xl border border-border sm:block">
          <Skeleton className="h-32 w-32 shrink-0 rounded-none sm:aspect-[4/3] sm:h-auto sm:w-auto" />
          <div className="flex-1 space-y-3 p-3.5">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </li>
      ))}
    </ul>
  );
}
