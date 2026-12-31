import type { ReactNode } from "react";
import { Rail } from "@/components/home/Rail";
import { EventPosterCard } from "@/components/home/EventPosterCard";
import { usePublicEvents, type PublicEventParams } from "@/hooks/usePublicEvents";
import { mapPublicEventToExhibition } from "@/hooks/usePublicExhibitions";

interface EventsQueryRailProps {
  id: string;
  title: ReactNode;
  subtitle?: string;
  /** The same filters the "See all" link opens, so the rail is a preview of that list. */
  params: Pick<PublicEventParams, "price" | "sort">;
  seeAllTo: string;
  tag?: string;
  /** Event ids another row on the page already shows: a row with nothing new to add is left out. */
  alreadyShown?: string[];
}

const RAIL_SIZE = 8;

/**
 * A home rail that previews one filtered /events list (free events, most popular). It draws nothing while loading,
 * on an error, or when nothing matches, so the home page never shows an empty or broken row.
 */
export function EventsQueryRail({ id, title, subtitle, params, seeAllTo, tag, alreadyShown }: EventsQueryRailProps) {
  const { data } = usePublicEvents({ ...params, when: "upcoming", page: 1, limit: RAIL_SIZE });
  const events = data?.events ?? [];
  if (events.length === 0 || (alreadyShown && events.every((event) => alreadyShown.includes(event.id)))) return null;
  return (
    <Rail id={id} title={title} subtitle={subtitle} seeAllTo={seeAllTo}>
      {events.map((event) => (
        <EventPosterCard key={event.id} exhibition={mapPublicEventToExhibition(event)} tag={tag} />
      ))}
    </Rail>
  );
}
