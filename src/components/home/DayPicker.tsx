import { Link } from "react-router-dom";
import { HomeSection, SWIPE_ROW } from "@/components/home/HomeSection";
import type { HomeSections } from "@/hooks/useHomepage";
import { cn } from "@/lib/utils";

const part = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });

/** The next twelve days with how much is on; the two busiest stand out. A day opens the list for that day. */
export function DayPicker({ days }: { days: HomeSections["days"] }) {
  if (days.items.length === 0) return null;
  const busiest = [...days.items].sort((a, b) => b.count - a.count).slice(0, 2).filter((d) => d.count > 1).map((d) => d.date);
  return (
    <HomeSection
      id="home-days"
      title="Pick a day"
      subtitle={days.city ? `Tap a day and see everything on in ${days.city}.` : "Tap a day and see everything on it."}
      link={{ to: "/expo-calendar", label: "Full calendar" }}
    >
      <ul className={cn(SWIPE_ROW, "gap-2 md:grid-cols-12 md:gap-2.5")}>
        {days.items.map((day, i) => {
          const hot = busiest.includes(day.date);
          const face = "block h-full w-16 rounded-2xl border px-1 py-3 text-center md:w-auto";
          const label = (
            <>
              <span className="block text-xs font-medium">{i === 0 ? "Today" : part(day.date, { weekday: "short" })}</span>
              <span className="block font-display text-2xl font-semibold leading-snug">{part(day.date, { day: "numeric" })}</span>
              <span className={cn("block text-xs", hot && "font-semibold")}>{day.count === 0 ? "Quiet" : `${day.count} ${day.count === 1 ? "event" : "events"}`}</span>
            </>
          );
          return (
            <li key={day.date} className="shrink-0 snap-start">
              {day.count === 0 ? (
                <span className={cn(face, "border-border text-muted-foreground")}>{label}</span>
              ) : (
                <Link
                  to={`/events?${new URLSearchParams({ ...(days.city ? { city: days.city } : {}), dateFrom: day.date, dateTo: day.date })}`}
                  aria-label={`${part(day.date, { weekday: "long", day: "numeric", month: "long" })}, ${day.count} ${day.count === 1 ? "event" : "events"}`}
                  className={cn(
                    face,
                    "transition-[transform,box-shadow] duration-fast ease-standard hover:-translate-y-1 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transform-none",
                    hot ? "border-transparent bg-sun text-sun-foreground" : "border-border bg-card",
                  )}
                >
                  {label}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </HomeSection>
  );
}
