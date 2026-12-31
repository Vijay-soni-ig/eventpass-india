import { useNavigate } from "react-router-dom";
import { Link } from "react-router-dom";
import { Dices } from "lucide-react";
import { HomeSection } from "@/components/home/HomeSection";
import { EventPhoto } from "@/components/home/EventPhoto";
import type { HomeSections } from "@/hooks/useHomepage";
import { getPublicDetailPath } from "@/lib/publicUrls";
import { categoryIcon, tileColour } from "@/lib/homePage";
import { cn } from "@/lib/utils";
import type { Exhibition } from "@/types/exhibitor";

function SurpriseButton({ events, className }: { events: Exhibition[]; className?: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      onClick={() => navigate(getPublicDetailPath(events[Math.floor(Math.random() * events.length)]))}
      className={cn(
        "h-11 items-center justify-center gap-2 rounded-full bg-sun px-5 font-semibold text-sun-foreground shadow-md transition-transform duration-fast ease-standard hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transform-none",
        className,
      )}
    >
      <Dices className="h-5 w-5" aria-hidden="true" />
      Surprise me
    </button>
  );
}

/** Categories with something on, as big colourful buttons, and one button that opens a random coming event. */
export function MoodTiles({ categories, surprise }: { categories: HomeSections["categories"]; surprise: Exhibition[] }) {
  if (categories.length < 2) return null;
  const canSurprise = surprise.length > 1;
  return (
    <HomeSection
      id="home-mood"
      title="What are you in the mood for?"
      link={{ to: "/events", label: "All categories" }}
      actions={canSurprise ? <SurpriseButton events={surprise} className="hidden -rotate-1 sm:inline-flex" /> : undefined}
    >
      <ul className="grid grid-cols-2 gap-2.5 min-[430px]:grid-cols-3 sm:gap-4 lg:grid-cols-6">
        {categories.map((category, i) => {
          const Icon = categoryIcon(category.name);
          return (
            <li key={category.id}>
              <Link
                to={`/events?categoryId=${encodeURIComponent(category.id)}`}
                className={cn(
                  "relative block h-32 overflow-hidden rounded-2xl p-3 text-on-brand transition-[transform,box-shadow] duration-base ease-standard hover:-translate-y-1.5 hover:-rotate-1 hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transform-none sm:h-44 sm:rounded-3xl sm:p-4",
                  tileColour(i),
                )}
              >
                <Icon className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
                <span className="mt-1.5 line-clamp-2 block font-display font-semibold leading-tight sm:mt-2.5 sm:text-lg">{category.name}</span>
                <span className="mt-0.5 block text-xs sm:text-sm">{category.count} {category.count === 1 ? "event" : "events"}</span>
                <span aria-hidden="true" className="absolute -bottom-3 -right-3 h-14 w-14 overflow-hidden rounded-full border-4 border-on-brand/30 sm:-bottom-4 sm:-right-4 sm:h-24 sm:w-24">
                  <EventPhoto src={null} category={category.name} sizes="96px" className="h-full w-full object-cover" />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {canSurprise && <SurpriseButton events={surprise} className="mt-4 flex w-full sm:hidden" />}
    </HomeSection>
  );
}
