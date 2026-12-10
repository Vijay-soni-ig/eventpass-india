import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, MapPin, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useCity } from "@/hooks/useCityContext";
import { homeSearchPath } from "@/lib/homeSearch";

/**
 * The first thing under the banner: one clear line on what to do and a large search box.
 * The header has a search too, but it is small; this one is the main way in on a first visit.
 * The banner above stays pictures only (paid placements), so the search lives here, not on it.
 */
export function HomeSearch() {
  const navigate = useNavigate();
  const { city } = useCity();
  const [query, setQuery] = useState("");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    navigate(homeSearchPath(query, city));
  };

  return (
    <section aria-labelledby="home-search-heading" className="container mx-auto px-4 pt-8 sm:pt-10">
      <div className="mx-auto max-w-3xl text-center">
        <h2 id="home-search-heading" className="font-display text-2xl font-semibold sm:text-3xl">
          Find your next event
        </h2>
        <p className="mt-1 text-muted-foreground">Exhibitions, trade shows, conferences and more across India.</p>
        <form role="search" onSubmit={submit} className="mt-5 flex flex-col gap-2 sm:flex-row" aria-label="Search events">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              name="q"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search events, venues or cities"
              aria-label="Search events, venues or cities"
              autoComplete="off"
              enterKeyHint="search"
              className="h-12 w-full rounded-xl border border-input bg-card pl-12 pr-4 text-base shadow-sm placeholder:text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            />
          </div>
          <Button type="submit" size="lg" className="h-12 px-8">
            Search
          </Button>
        </form>
        <p className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {city && (
            <span className="inline-flex items-center gap-1" data-testid="home-search-city">
              <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
              Searching in {city}. Change the city from the menu at the top.
            </span>
          )}
          <span>Looking for something specific?</span>
          <Link to="/events" className="inline-flex items-center gap-1 py-2 font-medium text-primary underline-offset-4 hover:underline">
            Browse all events <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </p>
      </div>
    </section>
  );
}
