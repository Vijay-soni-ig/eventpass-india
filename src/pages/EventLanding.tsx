import { Fragment, useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { Calendar, ChevronDown, MapPin, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { EventListCard } from "@/components/events/EventListCard";
import { usePublicLanding, usePublicLandingLinks, type LandingFacet } from "@/hooks/usePublicLanding";
import { eventCountLabel } from "@/lib/eventLabels";
import { landingPath } from "@/lib/landingPaths";
import { useCity } from "@/hooks/useCityContext";
import { cn } from "@/lib/utils";

const SITE_URL = "https://exhibittix.com";

function FacetLinks({ title, items, hrefFor, icon: Icon }: { title: string; items: LandingFacet[]; hrefFor: (item: LandingFacet) => string; icon?: typeof MapPin }) {
  if (items.length === 0) return null;
  const headingId = `${title.replace(/\s+/g, "-").toLowerCase()}-heading`;
  return (
    <section aria-labelledby={headingId} className="mt-12">
      <h2 id={headingId} className="font-display text-xl font-semibold md:text-2xl">{title}</h2>
      <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {items.map((item) => (
          <li key={item.slug}>
            <Link to={hrefFor(item)} className="flex min-h-14 items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:border-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {Icon && <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{item.name}</span>
                <span className="block text-xs text-muted-foreground">{eventCountLabel(item.count, null)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Search landing page for a city, a category, or both (/events/in/pune, /events/category/music,
 * /events/in/pune/music): its own heading and text, the first events, links to the neighbouring
 * pages. The server serves the same content to crawlers. A page with nothing on says so and is not indexed.
 */
export default function EventLanding() {
  const { citySlug, categorySlug } = useParams<{ citySlug?: string; categorySlug?: string }>();
  const query = usePublicLanding(citySlug, categorySlug);
  const page = query.data;
  const linkedCities = usePublicLandingLinks().data?.cities ?? [];
  const canonicalPath = landingPath(citySlug ?? null, categorySlug ?? null);
  const { city: selectedCity, setCity } = useCity();
  const pageCityName = page?.city?.name ?? null;
  // The header's city control follows the page you are on.
  useEffect(() => {
    if (pageCityName && selectedCity !== pageCityName) setCity(pageCityName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageCityName]);

  if (query.isLoading) {
    return (
      <div className="min-h-screen bg-background">
        <Header />
        <main className="container mx-auto px-4 py-10" aria-busy="true">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="mt-4 h-5 w-full max-w-2xl" />
          <Skeleton className="mt-8 h-64 w-full" />
        </main>
        <Footer />
      </div>
    );
  }

  if (query.isError) {
    return (
      <div className="min-h-screen bg-background">
        <SeoHead robots="noindex,follow" />
        <Header />
        <main className="container mx-auto px-4 py-10"><ErrorState title="Couldn't load this page" description="Please try again." onRetry={() => query.refetch()} /></main>
        <Footer />
      </div>
    );
  }

  if (!page) {
    return (
      <div className="min-h-screen bg-background">
        <SeoHead title="No events here yet | ExhibitTix" description="There are no upcoming events here right now." canonicalUrl={canonicalPath} robots="noindex,follow" />
        <Header />
        <main className="container mx-auto px-4 py-10">
          <EmptyState
            icon={Calendar}
            title="No upcoming events here yet"
            description="Nothing is listed for this city or category right now. Browse everything that is on."
            action={<Button asChild><Link to="/events">Browse all events</Link></Button>}
          />
        </main>
        <Footer />
      </div>
    );
  }

  const { copy } = page;
  const crumbs: Array<{ name: string; to: string }> = [
    { name: "Home", to: "/" },
    { name: "Events", to: "/events" },
    ...(page.kind === "city-category" && page.city ? [{ name: page.city.name, to: landingPath(page.city.slug, null) }] : []),
  ];
  const structuredCrumbs = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      ...crumbs.map((crumb, index) => ({ "@type": "ListItem", position: index + 1, name: crumb.name, item: `${SITE_URL}${crumb.to}` })),
      { "@type": "ListItem", position: crumbs.length + 1, name: copy.heading, item: `${SITE_URL}${page.path}` },
    ],
  };
  const structuredList = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: copy.heading,
    itemListElement: page.topEvents.map((event, index) => ({ "@type": "ListItem", position: index + 1, url: `${SITE_URL}/event/${event.id}`, name: event.title })),
  };
  // The full, filterable list: the same events and more, with every filter the events page has.
  const allParams = new URLSearchParams();
  if (page.city) allParams.set("city", page.city.name);
  if (page.category) allParams.set("categoryId", page.category.id);

  return (
    <div className="min-h-screen bg-background">
      <SeoHead title={copy.title} description={copy.description.slice(0, 160)} canonicalUrl={page.path} robots="index,follow" ogTitle={copy.title} ogDescription={copy.description.slice(0, 160)} />
      <StructuredData id="landing-breadcrumb" data={structuredCrumbs} />
      <StructuredData id="landing-list" data={structuredList} />
      <Header />
      <main className="container mx-auto px-4 py-8 md:py-10">
        <Breadcrumb className="mb-4">
          <BreadcrumbList>
            {crumbs.map((crumb) => (
              <Fragment key={crumb.to}>
                <BreadcrumbItem><BreadcrumbLink asChild><Link to={crumb.to} className="inline-flex min-h-11 items-center">{crumb.name}</Link></BreadcrumbLink></BreadcrumbItem>
                <BreadcrumbSeparator />
              </Fragment>
            ))}
            <BreadcrumbItem><BreadcrumbPage>{copy.heading}</BreadcrumbPage></BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <header className="gradient-hero relative overflow-hidden rounded-2xl px-6 py-8 text-on-brand md:px-10 md:py-12">
          <div className="max-w-3xl">
            <p className="inline-flex items-center gap-1.5 rounded-full bg-on-brand/15 px-3 py-1 text-sm font-medium">
              <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
              {page.city?.name ?? page.category?.name ?? "India"}
              <span aria-hidden="true">·</span>
              {eventCountLabel(page.total, null)} coming up
            </p>
            <h1 className="mt-4 font-display text-3xl font-semibold md:text-5xl">{copy.heading}</h1>
            {page.nextEvent && (
              <p className="mt-3 flex items-center gap-2 text-on-brand/90">
                <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Next up: <span className="font-medium">{page.nextEvent.title}</span>{page.nextEvent.startDate ? <> on {new Date(page.nextEvent.startDate).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</> : null}</span>
              </p>
            )}
            <p className="mt-3 text-on-brand/85">{copy.intro[0]}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button asChild variant="secondary"><Link to={`/events?${allParams.toString()}`}>Filter all {page.total} events</Link></Button>
              <Button asChild variant="secondary"><Link to={`/events?${new URLSearchParams([...allParams, ["price", "free"]]).toString()}`}>Free events only</Link></Button>
            </div>
          </div>
        </header>

        {page.categories.length > 0 && (
          <nav aria-label="Event categories" className="-mx-4 mt-6 overflow-x-auto px-4 pb-1">
            <ul className="flex w-max gap-2">
              <li>
                <Link
                  to={landingPath(page.city?.slug ?? null, null)}
                  aria-current={page.kind === "city" ? "page" : undefined}
                  className={cn("inline-flex min-h-10 items-center rounded-full border px-4 text-sm font-medium transition-colors", page.kind === "city" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
                >
                  All events
                </Link>
              </li>
              {page.categories.map((item) => {
                const active = page.category?.slug === item.slug;
                return (
                  <li key={item.slug}>
                    <Link
                      to={landingPath(page.city?.slug ?? null, item.slug)}
                      aria-current={active ? "page" : undefined}
                      className={cn("inline-flex min-h-10 items-center rounded-full border px-4 text-sm font-medium transition-colors", active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
                    >
                      {item.name} <span className={cn("ml-1.5", active ? "text-primary-foreground/80" : "text-muted-foreground")}>{item.count}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}

        <section aria-labelledby="landing-events-heading" className="mt-8">
          <h2 id="landing-events-heading" className="mb-4 font-display text-xl font-semibold md:text-2xl">Upcoming events</h2>
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {page.topEvents.map((event) => <EventListCard key={event.id} event={event} ended={false} />)}
          </ul>
          {page.total > page.topEvents.length && (
            <div className="mt-8 text-center">
              <Button asChild variant="outline"><Link to={`/events?${allParams.toString()}`}>See all {page.total} events</Link></Button>
            </div>
          )}
        </section>

        <FacetLinks title={page.city ? "Explore other cities" : "Browse by city"} icon={MapPin} items={(page.cities.length > 0 ? page.cities : linkedCities).filter((item) => item.slug !== page.city?.slug)} hrefFor={(item) => landingPath(item.slug, page.category?.slug ?? null)} />

        <section aria-labelledby="landing-faq-heading" className="mt-12 grid gap-8 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <h2 id="landing-faq-heading" className="font-display text-xl font-semibold md:text-2xl">Questions</h2>
            <div className="mt-4 divide-y divide-border rounded-xl border border-border bg-card">
              {copy.faqs.map((faq) => (
                <details key={faq.question} className="group px-5 py-4">
                  <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-3 font-medium">
                    {faq.question}
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <p className="mt-2 text-muted-foreground">{faq.answer}</p>
                </details>
              ))}
            </div>
          </div>
          {copy.intro.length > 1 && (
            <aside className="rounded-xl border border-border bg-muted/40 p-5">
              <h2 className="font-display text-lg font-semibold">About {page.city?.name ?? page.category?.name}</h2>
              <div className="mt-2 space-y-3 text-sm text-muted-foreground">
                {copy.intro.slice(1).map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
              </div>
            </aside>
          )}
        </section>
      </main>
      <Footer />
    </div>
  );
}
