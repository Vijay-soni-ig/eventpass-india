import { Link, useParams } from "react-router-dom";
import { Building2, Globe, MapPin } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { useDirectoryExhibitor } from "@/hooks/useExhibitorDirectory";
import { ApiError } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";
import { resolveAssetUrl } from "@/lib/utils";

const ExhibitorProfile = () => {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, isError, error, refetch } = useDirectoryExhibitor(id);
  const notFound = isError && error instanceof ApiError && error.status === 404;
  const b = data?.business;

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
            <header className="flex items-start gap-5">
              {b.logoUrl ? (
                <img src={resolveAssetUrl(b.logoUrl)} alt={`${b.companyName} logo`} className="h-20 w-20 shrink-0 rounded-xl border object-contain" />
              ) : (
                <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground"><Building2 className="h-8 w-8" aria-hidden="true" /></div>
              )}
              <div className="min-w-0">
                <h1 className="font-display text-2xl font-semibold">{b.companyName}</h1>
                {b.featured && <span className="mt-1 inline-block rounded-full border border-warning/40 px-2 py-0.5 text-xs font-semibold text-warning-ink">Featured</span>}
                {b.businessType && <p className="text-muted-foreground">{b.businessType}</p>}
                {b.directoryTagline && <p className="mt-2">{b.directoryTagline}</p>}
                {b.products && <p className="mt-2 break-words text-sm"><span className="text-muted-foreground">Exhibits: </span>{b.products}</p>}
                <p className="mt-3 flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
                  {b.directoryCity && <span className="flex items-center gap-1"><MapPin className="h-4 w-4" aria-hidden="true" />{b.directoryCity}</span>}
                  {b.website && <a href={b.website} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1 hover:text-primary"><Globe className="h-4 w-4" aria-hidden="true" />Website</a>}
                </p>
              </div>
            </header>
            <section aria-labelledby="exhibiting-heading" className="space-y-3">
              <h2 id="exhibiting-heading" className="font-display text-lg font-semibold">Exhibiting at</h2>
              {data.events.length === 0 ? (
                <p className="text-muted-foreground">No upcoming events right now.</p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {data.events.map((e) => (
                    <li key={e.id}>
                      <Link to={`/event/${e.id}`} className="flex items-center justify-between gap-3 p-4 hover:bg-muted/50">
                        <span className="font-medium">{e.title}</span>
                        <span className="text-sm text-muted-foreground">{[e.startDate ? formatShortDate(e.startDate) : null, e.city].filter(Boolean).join(" · ")}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <Button asChild variant="outline"><Link to="/exhibitor-directory">All exhibitors</Link></Button>
          </article>
        )}
      </main>
      <Footer />
    </div>
  );
};

export default ExhibitorProfile;
