import { Link } from "react-router-dom";
import { ArrowRight, CalendarDays, MapPin, Users } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Reveal } from "@/components/ui/reveal";
import { Skeleton } from "@/components/ui/skeleton";
import { resolveAssetUrl } from "@/lib/utils";
import { useHomeSpotlight } from "@/hooks/useHomepage";

/** Organizers with events on sale right now, most followed first. Each card opens their page, where their events can be booked. */
export function PopularOrganizersSection() {
  const { data, isLoading } = useHomeSpotlight();
  const organizers = data?.organizers ?? [];

  if (isLoading) {
    return (
      <section className="container mx-auto px-4 py-10" aria-busy="true" aria-label="Popular organizers">
        <Skeleton className="mb-5 h-7 w-56" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      </section>
    );
  }
  // An empty section would only look broken, so it is left out.
  if (organizers.length === 0) return null;

  return (
    <Reveal as="section" className="container mx-auto px-4 py-10" aria-labelledby="popular-organizers-heading">
      <div className="mb-5 flex items-end justify-between">
        <div>
          <h2 id="popular-organizers-heading" className="font-display text-2xl font-semibold">
            Popular organizers
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">Follow organizers you like and book their events.</p>
        </div>
        <Link to="/find-organizers" className="ml-4 flex shrink-0 items-center gap-1 text-sm text-primary hover:underline">
          See all organizers <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {organizers.map((o) => (
          <li key={o.id}>
            <Link
              to={`/organizers/${encodeURIComponent(o.slug)}`}
              className="flex h-full items-center gap-3 rounded-xl border border-border bg-card p-4 transition-[colors,transform,box-shadow] duration-fast ease-standard hover:-translate-y-0.5 hover:border-primary hover:shadow-md motion-reduce:transform-none"
            >
              <Avatar className="h-14 w-14 shrink-0 border border-border">
                <AvatarImage src={o.logoUrl ? resolveAssetUrl(o.logoUrl) : undefined} alt="" />
                <AvatarFallback className="text-lg font-semibold">{o.name.trim().charAt(0).toUpperCase() || "?"}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{o.name}</p>
                {o.city && (
                  <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                    <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                    {o.city}
                  </p>
                )}
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <CalendarDays className="h-3 w-3" aria-hidden="true" />
                    {o.liveEvents} upcoming {o.liveEvents === 1 ? "event" : "events"}
                  </span>
                  {o.followers > 0 && (
                    <span className="inline-flex items-center gap-1">
                      <Users className="h-3 w-3" aria-hidden="true" />
                      {o.followers.toLocaleString("en-IN")}
                    </span>
                  )}
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </Reveal>
  );
}
