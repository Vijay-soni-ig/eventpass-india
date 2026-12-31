import { useState } from "react";
import { Link } from "react-router-dom";
import { Ticket } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { Skeleton } from "@/components/ui/skeleton";
import { formatShortDate } from "@/lib/dateFormat";
import { getPublicEventPath } from "@/lib/publicUrls";
import { resolveAssetUrl } from "@/lib/utils";
import { useHomeSpotlight, type HomePerformer } from "@/hooks/useHomepage";

function PerformerCard({ performer }: { performer: HomePerformer }) {
  const [failed, setFailed] = useState(false);
  const eventPath = getPublicEventPath(performer.eventId);
  return (
    <li className="w-44 shrink-0 snap-start sm:w-auto">
      <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card">
        <Link
          to={`${eventPath}/participants/${encodeURIComponent(performer.id)}`}
          className="block aspect-square overflow-hidden bg-muted"
          aria-label={`${performer.name}, ${performer.role}`}
        >
          {failed ? (
            <span className="flex h-full w-full items-center justify-center font-display text-4xl font-semibold text-muted-foreground" aria-hidden="true">
              {performer.name.trim().charAt(0).toUpperCase()}
            </span>
          ) : (
            <img
              src={resolveAssetUrl(performer.photoUrl)}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setFailed(true)}
              className="h-full w-full object-cover transition-transform duration-slow ease-standard hover:scale-105 motion-reduce:transform-none"
            />
          )}
        </Link>
        <div className="flex flex-1 flex-col gap-1 p-3">
          <p className="truncate font-semibold">{performer.name}</p>
          <p className="truncate text-xs text-muted-foreground">{performer.role}</p>
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
            {performer.eventTitle}
            {performer.eventStart ? ` · ${formatShortDate(performer.eventStart)}` : ""}
          </p>
          <Button asChild size="sm" variant="outline" className="mt-auto w-full gap-1.5">
            <Link to={eventPath}>
              <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
              Get tickets
            </Link>
          </Button>
        </div>
      </div>
    </li>
  );
}

/** Speakers, singers and other performers organizers have made public on events that are on now, each with a way to book. */
export function PerformersSection() {
  const { data, isLoading } = useHomeSpotlight();
  const performers = data?.performers ?? [];

  if (isLoading) {
    return (
      <section className="container mx-auto px-4 pt-9 sm:pt-12" aria-busy="true" aria-label="Artists and speakers">
        <Skeleton className="mb-5 h-7 w-56" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="aspect-[3/4] rounded-xl" />
          ))}
        </div>
      </section>
    );
  }
  if (performers.length === 0) return null;

  return (
    <Reveal as="section" className="container mx-auto px-4 pt-9 sm:pt-12" aria-labelledby="performers-heading">
      <div className="mb-5">
        <h2 id="performers-heading" className="font-display text-xl font-semibold sm:text-2xl">
          Artists &amp; speakers
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">See who is on stage, then book the event.</p>
      </div>
      {/* Phones: swipeable rail; wider screens: grid. */}
      <ul className="-mx-4 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-3 sm:overflow-visible sm:px-0 sm:pb-0 lg:grid-cols-6">
        {performers.map((p) => (
          <PerformerCard key={p.id} performer={p} />
        ))}
      </ul>
    </Reveal>
  );
}
