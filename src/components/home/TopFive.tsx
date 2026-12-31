import { Link } from "react-router-dom";
import { EventPhoto } from "@/components/home/EventPhoto";
import { HomeSection, SWIPE_ROW } from "@/components/home/HomeSection";
import type { HomeSections } from "@/hooks/useHomepage";
import { eventDayLabel } from "@/lib/homePage";
import { getPublicEventPath } from "@/lib/publicUrls";
import { cn } from "@/lib/utils";

/** The five events most people saved or booked in the last seven days. */
export function TopFive({ top }: { top: HomeSections["top"] }) {
  if (top.events.length === 0) return null;
  return (
    <HomeSection
      id="home-top"
      title={`Top 5 in ${top.city ?? "India"} this week`}
      subtitle="What people saved and booked most in the last seven days."
      link={{ to: `/events?${new URLSearchParams({ sort: "popular", ...(top.city ? { city: top.city } : {}) })}`, label: "See all", about: "popular events" }}
      panelClassName="bg-brand-navy-deep text-on-brand"
      linkClassName="text-on-brand"
    >
      <ol className={cn(SWIPE_ROW, "gap-5 md:grid-cols-5")}>
        {top.events.map((event, i) => (
          <li key={event.id} className="w-44 shrink-0 snap-start md:w-auto">
            <Link to={getPublicEventPath(event.id)} className="group relative block rounded-xl pl-7 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-on-brand lg:pl-9">
              <span className="block h-40 overflow-hidden rounded-2xl lg:h-52">
                <EventPhoto src={event.coverImageUrl} category={event.category?.name} className="h-full w-full object-cover transition-transform duration-slow ease-standard motion-safe:group-hover:scale-105" />
              </span>
              <span className="absolute left-0 top-20 font-display text-8xl font-semibold leading-none tracking-tighter text-brand-navy-deep lg:top-28" style={{ WebkitTextStroke: "3px hsl(var(--sun))" }} aria-hidden="true">{i + 1}</span>
              <span className="mt-3 line-clamp-2 block font-semibold leading-snug">{event.title}</span>
              <span className="mt-0.5 block text-sm opacity-85">{eventDayLabel(event.startDate)}</span>
            </Link>
          </li>
        ))}
      </ol>
    </HomeSection>
  );
}
