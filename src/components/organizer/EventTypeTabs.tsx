import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";

const TABS = [
  { label: "All events", to: "/organizer/events" },
  { label: "Exhibitions & stalls", to: "/organizer/exhibitions" },
];

/** One "Events" area in the sidebar; exhibition (stall-based) events are a view within it. */
export function EventTypeTabs() {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Event types" className="flex gap-1 border-b">
      {TABS.map((tab) => {
        const active = pathname === tab.to;
        return (
          <Link
            key={tab.to}
            to={tab.to}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              active ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
