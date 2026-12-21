import { Link } from "react-router-dom";
import { ArrowRight, Quote } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { caseStudyPath, publishedCaseStudies } from "@/lib/caseStudies";

const CaseStudies = () => {
  const studies = publishedCaseStudies();
  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="Organizer stories | ExhibitTix"
        description="How event organizers use ExhibitTix to sell tickets and stalls and run entry on the day."
        canonicalUrl="/case-studies"
        robots={studies.length > 0 ? undefined : "noindex,follow"}
      />
      <Header />
      <main>
        <MarketingHero eyebrow="Organizer stories" title="How organizers use ExhibitTix" description="Real events, in the organizers' own words." />
        <section className="section-padding">
          <div className="container mx-auto">
            {studies.length === 0 ? (
              <div className="mx-auto max-w-md text-center" role="status">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <Quote className="h-6 w-6" aria-hidden="true" />
                </div>
                <h2 className="font-display text-xl font-semibold">Stories are coming</h2>
                <p className="mt-2 text-muted-foreground">
                  We publish an organizer's story only when they have approved it. Ran an event with ExhibitTix and want to share what worked? Tell us.
                </p>
                <Button asChild className="mt-6"><Link to="/contact">Contact us</Link></Button>
              </div>
            ) : (
              <ul className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {studies.map((study) => (
                  <li key={study.slug}>
                    <Link to={caseStudyPath(study.slug)} className="block h-full">
                      <Card className="card-premium group h-full">
                        <CardContent className="flex h-full flex-col p-6">
                          <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">{study.organizerName}</p>
                          <h2 className="font-display text-lg font-semibold group-hover:text-primary">{study.title}</h2>
                          <p className="mt-2 flex-1 text-sm text-muted-foreground">{study.summary}</p>
                          <ArrowRight className="mt-4 h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                        </CardContent>
                      </Card>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default CaseStudies;
