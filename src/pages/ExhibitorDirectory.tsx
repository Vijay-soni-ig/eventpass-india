import { useState } from "react";
import { Link } from "react-router-dom";
import { Building2, MapPin, Search } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { useExhibitorDirectory } from "@/hooks/useExhibitorDirectory";
import { resolveAssetUrl } from "@/lib/utils";

/** Businesses that chose to be listed and passed verification. Search by name, trade or city. */
const ExhibitorDirectory = () => {
  const [q, setQ] = useState("");
  const [city, setCity] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading, isError, refetch, isFetching } = useExhibitorDirectory({ q: q.trim(), city: city.trim(), page });
  const businesses = data?.businesses ?? [];
  const total = data?.total ?? 0;
  const pageSize = data?.pageSize ?? 24;
  const filtered = q.trim() !== "" || city.trim() !== "";

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="Exhibitor directory | ExhibitTix"
        description="Find verified exhibitors on ExhibitTix by name, product or city, and see the upcoming events they are exhibiting at."
        canonicalUrl="/exhibitor-directory"
        robots={total > 0 || filtered ? undefined : "noindex,follow"}
      />
      <Header />
      <main>
        <MarketingHero photo="exhibition" title="Exhibitor directory" description="Verified businesses that exhibit at events on ExhibitTix.">
          <form role="search" className="flex max-w-xl flex-col gap-1.5 rounded-2xl bg-card p-1.5 text-foreground sm:flex-row" onSubmit={(e) => e.preventDefault()}>
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input aria-label="Search exhibitors" className="h-11 border-0 bg-card pl-9 shadow-none md:h-11" placeholder="Name or product" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} maxLength={80} />
            </div>
            <Input aria-label="City" className="h-11 border-0 bg-muted shadow-none sm:w-40 md:h-11" placeholder="City" value={city} onChange={(e) => { setCity(e.target.value); setPage(1); }} maxLength={120} />
          </form>
        </MarketingHero>
        <section className="py-8 md:py-10">
          <div className="container mx-auto space-y-8 px-4">
            {isLoading ? (
              <LoadingState label="Loading exhibitors..." />
            ) : isError ? (
              <ErrorState description="Couldn't load the directory." onRetry={() => refetch()} />
            ) : businesses.length === 0 ? (
              <div className="mx-auto max-w-md text-center" role="status">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary"><Building2 className="h-6 w-6" aria-hidden="true" /></div>
                <h2 className="font-display text-xl font-semibold">{filtered ? "No exhibitors match" : "No exhibitors listed yet"}</h2>
                <p className="mt-2 text-muted-foreground">{filtered ? "Try a different name, product or city." : "Exhibitors appear here once they verify their business and choose to be listed."}</p>
                <Button asChild variant="outline" className="mt-6"><Link to="/exhibitors">Exhibit with us</Link></Button>
              </div>
            ) : (
              <>
                <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-busy={isFetching}>
                  {businesses.map((b) => (
                    <li key={b.id}>
                      <Link to={`/exhibitor-directory/${b.id}`} className="block h-full">
                        <Card className="card-premium group h-full">
                          <CardContent className="flex h-full gap-4 p-4">
                            {b.logoUrl ? (
                              <img src={resolveAssetUrl(b.logoUrl)} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-lg border object-contain" />
                            ) : (
                              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Building2 className="h-6 w-6" aria-hidden="true" /></div>
                            )}
                            <div className="min-w-0">
                              <h2 className="font-display font-semibold group-hover:text-primary">{b.companyName}</h2>
                              {b.featured && <span className="mt-1 inline-block rounded-full border border-warning/40 px-2 py-0.5 text-xs font-semibold text-warning-ink" data-testid="exhibitor-featured">Featured</span>}
                              {(b.products || b.businessType) && <p className="line-clamp-2 break-words text-sm text-muted-foreground">{b.products || b.businessType}</p>}
                              {b.directoryTagline && <p className="mt-1 line-clamp-2 text-sm">{b.directoryTagline}</p>}
                              {b.directoryCity && <p className="mt-2 flex items-center gap-1 text-sm text-muted-foreground"><MapPin className="h-3.5 w-3.5" aria-hidden="true" />{b.directoryCity}</p>}
                            </div>
                          </CardContent>
                        </Card>
                      </Link>
                    </li>
                  ))}
                </ul>
                {total > pageSize && (
                  <div className="flex items-center justify-center gap-3">
                    <Button variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                    <span className="text-sm text-muted-foreground">Page {page} of {Math.ceil(total / pageSize)}</span>
                    <Button variant="outline" disabled={page * pageSize >= total} onClick={() => setPage((p) => p + 1)}>Next</Button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default ExhibitorDirectory;
