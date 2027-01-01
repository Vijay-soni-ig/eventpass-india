import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { SaveButton } from "@/components/SaveButton";
import { EventPhoto } from "@/components/home/EventPhoto";
import { cn } from "@/lib/utils";

/** Every grid of event cards: five in a row on a computer, then four, three and two. On a phone they stack as short, wide cards. */
export const EVENT_GRID = "grid gap-3 sm:grid-cols-2 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5";

/** The same cards beside the account menu, which takes one column. */
export const ACCOUNT_EVENT_GRID = "grid gap-3 sm:grid-cols-2 sm:gap-4 md:grid-cols-3 xl:grid-cols-4";

interface EventTileProps {
  path: string;
  title: string;
  photo: string | null;
  category?: string | null;
  /** On the picture: the day, or the start time under a day heading. */
  badge?: string | null;
  place?: string | null;
  price?: ReactNode;
  /** One true reason to look closer. */
  fact?: ReactNode;
  sponsored?: boolean;
  /** The listing id a save is kept against; without one there is no save button. */
  saveId?: string | null;
  /** "row": one card in a row that swipes sideways on a phone. "grid": stacked, picture on the left on a phone. */
  layout?: "grid" | "row";
}

/** The one event card of the visitor side: picture, name, place, price and one reason to look closer. */
export function EventTile({ path, title, photo, category, badge, place, price, fact, sponsored, saveId, layout = "grid" }: EventTileProps) {
  const row = layout === "row";
  return (
    <li className={cn("group relative min-w-0", row && "w-56 shrink-0 snap-start md:w-auto")}>
      <Link
        to={path}
        className={cn(
          "flex h-full overflow-hidden rounded-2xl border border-border bg-card transition-[transform,box-shadow] duration-base ease-standard hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-safe:group-hover:-translate-y-1.5",
          row ? "flex-col" : "sm:flex-col",
        )}
      >
        <div className={cn("relative shrink-0 overflow-hidden bg-muted", row ? "h-44 sm:h-48" : "min-h-32 w-32 sm:aspect-[4/3] sm:min-h-0 sm:w-auto")}>
          <EventPhoto src={photo} category={category} className="absolute inset-0 h-full w-full object-cover transition-transform duration-slow ease-standard motion-safe:group-hover:scale-105" />
          {badge && <span className={cn("absolute rounded-lg bg-card px-2 py-1 text-xs font-semibold shadow-sm sm:px-2.5 sm:text-sm", row ? "bottom-3 left-3" : "bottom-2 left-2 sm:bottom-3 sm:left-3")}>{badge}</span>}
        </div>
        <div className="flex min-w-0 flex-1 flex-col p-3.5">
          {sponsored && <span className="mb-1 text-xs font-medium text-muted-foreground" data-testid="event-card-featured">Sponsored</span>}
          <h3 className={cn("line-clamp-2 font-semibold leading-snug", !row && saveId && "pr-9 sm:pr-0")}>{title}</h3>
          {place && <span className="mt-1 truncate text-sm text-muted-foreground">{place}</span>}
          <span className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-3">
            {price}
            {fact}
          </span>
        </div>
      </Link>
      {saveId && <SaveButton exhibitionId={saveId} returnTo={path} iconOnly />}
    </li>
  );
}
