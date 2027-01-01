import { Fragment, useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { Calendar, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { PageBand } from "@/components/layout/PageBand";
import { CategoryTiles } from "@/components/events/CategoryTiles";
import { EVENT_GRID } from "@/components/events/EventTile";
import { EventListCard } from "@/components/events/EventListCard";
import { usePublicLanding, usePublicLandingLinks, type LandingFacet } from "@/hooks/usePublicLanding";
import { eventCountLabel } from "@/lib/eventLabels";
import { bandPhoto } from "@/lib/bandPhoto";
import { findCatalogCity } from "@/lib/cityMatch";
import { usePublicCities } from "@/hooks/usePublicCities";
import { landingPath } from "@/lib/landingPaths";
import { useCity } from "@/hooks/useCityContext";
import { FaqList } from "@/components/ui/faq-list";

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
            <Link to={hrefFor(item)} className="flex min-h-14 items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 transition-colors hover:border-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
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
  const catalogCity = findCatalogCity(usePublicCities().data ?? [], page?.city?.name);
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
      <main className="container mx-auto px-4 pb-10 pt-2 sm:pt-3">
        <Breadcrumb className="mb-1 sm:mb-2">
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

        <PageBand
          title={copy.heading}
          photo={bandPhoto(catalogCity, page.category?.name)}
          description={
            <>
              <p>{eventCountLabel(page.total, null)} coming up</p>
              {page.nextEvent && <p className="mt-1">Next up: <span className="font-medium">{page.nextEvent.title}</span>{page.nextEvent.startDate ? <> on {new Date(page.nextEvent.startDate).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}</> : null}</p>}
            </>
          }
        >
          <div className="flex flex-wrap gap-3">
            <Button asChild className="bg-card text-foreground hover:bg-card/90"><Link to={`/events?${allParams.toString()}`}>{page.total === 1 ? "See the event" : `Filter all ${page.total} events`}</Link></Button>
            <Button asChild variant="ghost" className="border border-on-brand/50 text-on-brand hover:bg-on-brand/10 hover:text-on-brand"><Link to={`/events?${new URLSearchParams([...allParams, ["price", "free"]]).toString()}`}>Free events only</Link></Button>
          </div>
        </PageBand>

        <CategoryTiles
          className="mt-4 sm:mt-5"
          tiles={page.categories.slice(0, 8).map((item) => ({ key: item.slug, name: item.name, count: item.count, to: landingPath(page.city?.slug ?? null, item.slug), selected: page.category?.slug === item.slug }))}
        />

        <section aria-labelledby="landing-events-heading" className="mt-8">
          <h2 id="landing-events-heading" className="mb-4 font-display text-xl font-semibold md:text-2xl">Upcoming events</h2>
          <ul className={EVENT_GRID}>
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
            <FaqList className="mt-4" items={copy.faqs} />
          </div>
          {copy.intro.length > 0 && (
            <aside className="rounded-2xl bg-sun-soft p-5 text-sun-foreground">
              <h2 className="font-display text-lg font-semibold">About {page.city?.name ?? page.category?.name}</h2>
              <div className="mt-2 space-y-3 text-sm">
                {copy.intro.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
              </div>
            </aside>
          )}
        </section>
      </main>
      <Footer />
    </div>
  );
}
