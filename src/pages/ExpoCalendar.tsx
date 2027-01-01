import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, ChevronRight, MapPin, Search } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useExpoCalendar, type ExpoCalendarEntry } from "@/hooks/useExpoCalendar";
import { expoDates, expoFilterOptions, exposByMonth, filterExpos } from "@/lib/expoCalendar";

const ALL = "all";

const dayPart = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "UTC" });

function ExpoRow({ entry }: { entry: ExpoCalendarEntry }) {
  return (
    <li>
      <Link to={entry.path} className="group flex min-h-16 items-center gap-4 rounded-2xl border border-border bg-card p-3 pr-4 transition-[border-color,box-shadow] duration-base ease-standard hover:border-primary hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span aria-hidden="true" className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-brand-navy text-on-brand">
          <span className="text-xs font-semibold uppercase leading-none">{dayPart(entry.startDate, { month: "short" })}</span>
          <span className="mt-1 font-display text-xl font-semibold leading-none">{dayPart(entry.startDate, { day: "numeric" })}</span>
        </span>
        <div className="min-w-0 flex-1 md:grid md:grid-cols-[11rem_1fr] md:items-center md:gap-6">
          <p className="text-sm font-medium text-primary">{expoDates(entry.startDate, entry.endDate)}</p>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="font-display font-semibold group-hover:text-primary">{entry.name}</h3>
              {entry.kind === "event" && <Badge variant="secondary">Book here</Badge>}
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">{[entry.city, entry.venue, entry.category?.name].filter(Boolean).join(" · ") || "Place to be announced"}</p>
          </div>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}

/** Every expo ahead, month by month: ours, and the ones we only list. */
export default function ExpoCalendar() {
  const { data, isLoading, isError, refetch } = useExpoCalendar();
  const [filters, setFilters] = useState({ search: "", city: "", category: "" });
  const entries = useMemo(() => data ?? [], [data]);
  const options = useMemo(() => expoFilterOptions(entries), [entries]);
  const shown = useMemo(() => filterExpos(entries, filters), [entries, filters]);
  const months = useMemo(() => exposByMonth(shown, new Date().toLocaleDateString("en-CA")), [shown]);
  const filtered = Boolean(filters.search.trim() || filters.city || filters.category);
  const clear = () => setFilters({ search: "", city: "", category: "" });

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="Expo calendar: upcoming exhibitions and trade shows in India | ExhibitTix"
        description="Upcoming exhibitions and trade shows in India by month, city and industry, with dates, venue and the official website of each."
        canonicalUrl="/expo-calendar"
        robots={data && data.length === 0 ? "noindex,follow" : undefined}
      />
      <Header />
      <main>
        <MarketingHero photo="exhibition" title="Expo calendar" description="Upcoming exhibitions and trade shows, month by month." />
        <section className="py-8 md:py-12">
          <div className="container mx-auto max-w-5xl space-y-8 px-4">
            {isLoading ? (
              <div className="space-y-3" aria-busy="true" aria-label="Loading expos">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}</div>
            ) : isError ? (
              <ErrorState title="Couldn't load the calendar" description="Please try again." onRetry={() => refetch()} />
            ) : entries.length === 0 ? (
              <EmptyState icon={CalendarDays} title="No expos listed yet" description="New dates are added as they are announced." action={<Button asChild variant="outline"><Link to="/events">Browse events</Link></Button>} />
            ) : (
              <>
                <form role="search" className="grid gap-3 sm:grid-cols-[1fr_11rem_13rem]" onSubmit={(e) => e.preventDefault()}>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input aria-label="Search expos" className="pl-9" placeholder="Name, place or industry" value={filters.search} maxLength={80} onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
                  </div>
                  <Select value={filters.city || ALL} onValueChange={(v) => setFilters({ ...filters, city: v === ALL ? "" : v })}>
                    <SelectTrigger aria-label="City"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value={ALL}>All cities</SelectItem>{options.cities.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                  <Select value={filters.category || ALL} onValueChange={(v) => setFilters({ ...filters, category: v === ALL ? "" : v })}>
                    <SelectTrigger aria-label="Industry"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value={ALL}>All industries</SelectItem>{options.categories.map((c) => <SelectItem key={c.slug} value={c.slug}>{c.name}</SelectItem>)}</SelectContent>
                  </Select>
                </form>

                <p role="status" className="sr-only">{shown.length} {shown.length === 1 ? "expo" : "expos"}</p>
                {months.length === 0 ? (
                  <EmptyState icon={MapPin} title="No expos match" description="Try another city or industry." action={<Button variant="outline" onClick={clear}>Show all expos</Button>} />
                ) : months.map((month) => (
                  <section key={month.key} aria-labelledby={`month-${month.key}`}>
                    <h2 id={`month-${month.key}`} className="font-display text-xl font-semibold">{month.label}</h2>
                    <ul className="mt-3 space-y-3">{month.entries.map((entry) => <ExpoRow key={`${entry.kind}-${entry.id}`} entry={entry} />)}</ul>
                  </section>
                ))}

                {!(filtered && months.length === 0) && (
                  <p className="border-t border-border pt-6 text-sm text-muted-foreground">
                    Organize an expo? <Link to="/organizers" className="font-medium text-primary hover:underline">Run it on ExhibitTix</Link> and people can book here.
                  </p>
                )}
              </>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
