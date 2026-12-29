import { Link, useParams } from "react-router-dom";
import { BadgeCheck, Building2, FileText, Globe, MapPin } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { ShareLinkButton } from "@/components/ShareLinkButton";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { FollowExhibitorButton } from "@/components/exhibitor/FollowExhibitorButton";
import { useDirectoryExhibitor, type DirectoryEvent } from "@/hooks/useExhibitorDirectory";
import { ApiError } from "@/lib/apiClient";
import { expoDates } from "@/lib/expoCalendar";
import { formatPlace } from "@/lib/place";
import { followerCountLabel } from "@/lib/socialProof";
import { resolveAssetUrl } from "@/lib/utils";

/** One line for each expo: its name, dates and place, and their stall when they have one. */
function EventLines({ events }: { events: DirectoryEvent[] }) {
  return (
    <ul className="divide-y rounded-lg border">
      {events.map((e) => (
        <li key={e.id}>
          <Link to={`/event/${e.id}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-4 hover:bg-muted/50">
            <span className="min-w-0">
              <span className="block break-words font-medium">{e.title}</span>
              <span className="block text-sm text-muted-foreground">{[e.startDate ? expoDates(e.startDate.slice(0, 10), (e.endDate ?? e.startDate).slice(0, 10)) : "Dates to be announced", formatPlace(e.venue, e.city)].filter(Boolean).join(" · ")}</span>
            </span>
            {e.stalls.length > 0 && <span className="text-sm font-medium">{e.stalls.length === 1 ? "Stall" : "Stalls"} {e.stalls.join(", ")}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

const ExhibitorProfile = () => {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, isError, error, refetch } = useDirectoryExhibitor(id);
  const notFound = isError && error instanceof ApiError && error.status === 404;
  const b = data?.business;
  const products = b?.products?.split(",").map((product) => product.trim()).filter(Boolean) ?? [];

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title={b ? `${b.companyName} | Exhibitor | ExhibitTix` : "Exhibitor | ExhibitTix"}
        description={b ? (b.directoryTagline ?? `${b.companyName} exhibits at events on ExhibitTix.`) : "Exhibitor on ExhibitTix."}
        canonicalUrl={id ? `/exhibitor-directory/${id}` : "/exhibitor-directory"}
        robots={b ? undefined : "noindex,nofollow"}
      />
      <Header />
      <main className="container mx-auto max-w-3xl section-padding">
        {isLoading ? (
          <LoadingState label="Loading exhibitor..." />
        ) : notFound ? (
          <div className="text-center" role="status">
            <h1 className="font-display text-2xl font-semibold">Exhibitor not found</h1>
            <p className="mt-2 text-muted-foreground">This exhibitor is not listed.</p>
            <Button asChild className="mt-6"><Link to="/exhibitor-directory">Browse exhibitors</Link></Button>
          </div>
        ) : isError || !b ? (
          <ErrorState description="Couldn't load this exhibitor." onRetry={() => refetch()} />
        ) : (
          <article className="space-y-8">
            <header className="space-y-5">
              <div className="flex items-start gap-5">
                {b.logoUrl ? (
                  <img src={resolveAssetUrl(b.logoUrl)} alt={`${b.companyName} logo`} className="h-20 w-20 shrink-0 rounded-xl border object-contain" />
                ) : (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground"><Building2 className="h-8 w-8" aria-hidden="true" /></div>
                )}
                <div className="min-w-0">
                  <h1 className="break-words font-display text-2xl font-semibold">{b.companyName}</h1>
                  {/* Only a business we have checked has a page. */}
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                    <span className="flex items-center gap-1"><BadgeCheck className="h-4 w-4 text-success-ink" aria-hidden="true" />Verified business</span>
                    {b.directoryCity && <span className="flex items-center gap-1"><MapPin className="h-4 w-4" aria-hidden="true" />{b.directoryCity}</span>}
                    {b.featured && <span className="rounded-full border border-warning/40 px-2 py-0.5 text-xs font-semibold text-warning-ink">Featured</span>}
                  </p>
                  {(b.directoryTagline || b.businessType) && <p className="mt-2 break-words">{b.directoryTagline || b.businessType}</p>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <FollowExhibitorButton id={b.id} name={b.companyName} returnTo={`/exhibitor-directory/${b.id}`} />
                {b.brochureUrl && <Button asChild variant="outline" className="gap-2"><a href={b.brochureUrl} target="_blank" rel="noopener noreferrer"><FileText className="h-4 w-4" aria-hidden="true" />Brochure</a></Button>}
                {b.website && <Button asChild variant="outline" className="gap-2"><a href={b.website} target="_blank" rel="noopener noreferrer nofollow"><Globe className="h-4 w-4" aria-hidden="true" />Website</a></Button>}
                <ShareLinkButton title={b.companyName} />
                {!!b.followerCount && <p className="text-sm text-muted-foreground">{followerCountLabel(b.followerCount)}</p>}
              </div>
            </header>
            {products.length > 0 && (
              <section aria-labelledby="products-heading" className="space-y-3">
                <h2 id="products-heading" className="font-display text-lg font-semibold">What they show</h2>
                <ul className="flex flex-wrap gap-2">
                  {products.map((product) => <li key={product} className="max-w-full break-words rounded-full bg-secondary px-3 py-1.5 text-sm text-secondary-foreground">{product}</li>)}
                </ul>
              </section>
            )}
            <section aria-labelledby="exhibiting-heading" className="space-y-3">
              <h2 id="exhibiting-heading" className="font-display text-lg font-semibold">Meet them at</h2>
              {data.events.length === 0 ? (
                <p className="text-muted-foreground">No upcoming expo yet. Follow them, and we tell you when they get a place.</p>
              ) : (
                <EventLines events={data.events} />
              )}
            </section>
            {data.pastEvents.length > 0 && (
              <section aria-labelledby="past-heading" className="space-y-3">
                <h2 id="past-heading" className="font-display text-lg font-semibold">Past expos</h2>
                <EventLines events={data.pastEvents} />
              </section>
            )}
            <Button asChild variant="ghost" className="-ml-4 text-primary hover:text-primary"><Link to="/exhibitor-directory">All exhibitors</Link></Button>
          </article>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default ExhibitorProfile;
