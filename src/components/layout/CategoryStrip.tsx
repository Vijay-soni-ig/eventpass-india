import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { weekendRange } from "@/lib/weekend";

/**
 * One tap from a browsing page to an event list: all, "This weekend" and "Free". Categories are the colour tiles on the
 * home page and the filter on the events page, so they are not listed a third time here.
 * Each link is an ordinary /events URL, so it is shareable and the list page's own filter chips show it.
 */
export function CategoryStrip() {
  const location = useLocation();
  const current = new URLSearchParams(location.pathname.startsWith("/events") || location.pathname.startsWith("/exhibitions") ? location.search : "");
  const weekend = weekendRange();

  const items = [
    { key: "all", label: "All events", to: "/events", active: location.pathname === "/events" && ![...current.keys()].some((k) => k !== "page") },
    { key: "weekend", label: "This weekend", to: `/events?dateFrom=${weekend.dateFrom}&dateTo=${weekend.dateTo}`, active: current.get("dateFrom") === weekend.dateFrom && current.get("dateTo") === weekend.dateTo },
    { key: "free", label: "Free", to: "/events?price=free", active: current.get("price") === "free" },
  ];

  return (
    <nav aria-label="Browse events" className="min-w-0">
        <ul className="flex items-center gap-1 overflow-x-auto py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {items.map((item) => (
            <li key={item.key} className="shrink-0">
              <Link
                to={item.to}
                aria-current={item.active ? "page" : undefined}
                className={cn(
                  "flex min-h-9 items-center whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors",
                  item.active ? "bg-primary/10 text-primary dark:bg-primary/20 dark:text-foreground" : "text-foreground/70 hover:bg-muted hover:text-foreground",
                )}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
    </nav>
  );
}
