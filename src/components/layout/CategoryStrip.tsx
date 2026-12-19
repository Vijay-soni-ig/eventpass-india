import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { usePublicEventCategories } from "@/hooks/usePublicEvents";
import { weekendRange } from "@/lib/weekend";
import { showsCategoryStrip, STRIP_CATEGORY_LIMIT } from "@/lib/categoryStrip";

/**
 * One tap from a browsing page to a filtered event list: the first categories, plus "This weekend" and "Free".
 * Each link is an ordinary /events URL, so it is shareable and the list page's own filter chips show it.
 */
export function CategoryStrip() {
  const location = useLocation();
  const { data } = usePublicEventCategories();
  if (!showsCategoryStrip(location.pathname)) return null;
  const allCategories = data?.categories ?? [];
  const categories = allCategories.slice(0, STRIP_CATEGORY_LIMIT);
  const current = new URLSearchParams(location.pathname.startsWith("/events") || location.pathname.startsWith("/exhibitions") ? location.search : "");
  const weekend = weekendRange();

  const items = [
    { key: "all", label: "All events", to: "/events", active: location.pathname === "/events" && ![...current.keys()].some((k) => k !== "page") },
    ...categories.map((c) => ({ key: c.id, label: c.name, to: `/events?categoryId=${encodeURIComponent(c.id)}`, active: (current.get("categoryId") ?? current.get("category")) === c.id })),
    { key: "weekend", label: "This weekend", to: `/events?dateFrom=${weekend.dateFrom}&dateTo=${weekend.dateTo}`, active: current.get("dateFrom") === weekend.dateFrom && current.get("dateTo") === weekend.dateTo },
    { key: "free", label: "Free", to: "/events?price=free", active: current.get("price") === "free" },
    ...(allCategories.length > categories.length ? [{ key: "more", label: "More categories", to: "/events", active: false }] : []),
  ];

  return (
    <nav aria-label="Browse events by category" className="border-t border-border/50">
      <div className="container mx-auto px-4">
        <ul className="flex items-center gap-1 overflow-x-auto py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {items.map((item) => (
            <li key={item.key} className="shrink-0">
              <Link
                to={item.to}
                aria-current={item.active ? "page" : undefined}
                className={cn(
                  "flex min-h-9 items-center whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors",
                  item.active ? "bg-primary/10 text-primary" : "text-foreground/70 hover:bg-muted hover:text-foreground",
                )}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
