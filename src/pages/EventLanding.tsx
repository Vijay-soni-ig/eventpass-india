import { Fragment } from "react";
import { Link, useParams } from "react-router-dom";
import { Calendar } from "lucide-react";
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
import { usePublicLanding, type LandingFacet } from "@/hooks/usePublicLanding";
import { eventCountLabel } from "@/lib/eventLabels";
import { landingPath } from "@/lib/landingPaths";

const SITE_URL = "https://exhibittix.com";

function FacetLinks({ title, items, hrefFor }: { title: string; items: LandingFacet[]; hrefFor: (item: LandingFacet) => string }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={`${title.replace(/\s+/g, "-").toLowerCase()}-heading`} className="mt-10">
      <h2 id={`${title.replace(/\s+/g, "-").toLowerCase()}-heading`} className="font-display text-xl font-semibold">{title}</h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item.slug}>
            <Link to={hrefFor(item)} className="inline-flex min-h-10 items-center rounded-full border px-4 text-sm hover:bg-muted">
              {item.name} <span className="ml-1.5 text-muted-foreground">({item.count})</span>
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
  const canonicalPath = landingPath(citySlug ?? null, categorySlug ?? null);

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

        <header className="mb-6">
          <h1 className="font-display text-3xl font-semibold md:text-4xl">{copy.heading}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{eventCountLabel(page.total, null)} coming up</p>
          <div className="mt-4 max-w-3xl space-y-3 text-muted-foreground">
            {copy.intro.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </div>
        </header>

        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {page.topEvents.map((event) => <EventListCard key={event.id} event={event} ended={false} />)}
        </ul>
        {page.total > page.topEvents.length && (
          <div className="mt-8 text-center">
            <Button asChild variant="outline"><Link to={`/events?${allParams.toString()}`}>See all {page.total} events</Link></Button>
          </div>
        )}

        <FacetLinks title="Browse by category" items={page.categories} hrefFor={(item) => landingPath(page.city?.slug ?? null, item.slug)} />
        <FacetLinks title="Browse by city" items={page.cities} hrefFor={(item) => landingPath(item.slug, page.category?.slug ?? null)} />

        <section aria-labelledby="landing-faq-heading" className="mt-12 max-w-3xl">
          <h2 id="landing-faq-heading" className="font-display text-xl font-semibold">Questions</h2>
          <dl className="mt-4 space-y-5">
            {copy.faqs.map((faq) => (
              <div key={faq.question}>
                <dt className="font-medium">{faq.question}</dt>
                <dd className="mt-1 text-muted-foreground">{faq.answer}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
      <Footer />
    </div>
  );
}
