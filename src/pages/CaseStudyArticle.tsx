import { Link, useParams } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { caseStudyPath, findCaseStudy } from "@/lib/caseStudies";
import NotFound from "./NotFound";

const CaseStudyArticle = () => {
  const { slug } = useParams();
  const study = findCaseStudy(slug);
  if (!study) return <NotFound />;
  const isDraft = study.status === "draft";
  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title={`${study.title} | ExhibitTix`}
        description={study.summary}
        canonicalUrl={caseStudyPath(study.slug)}
        ogType="article"
        robots={isDraft ? "noindex,nofollow" : undefined}
      />
      <Header />
      <main>
        <MarketingHero align="left" eyebrow={`${study.organizerName} · ${study.eventName}`} title={study.title} description={study.summary} />
        <article className="section-padding">
          <div className="container mx-auto max-w-3xl">
            <Link to="/case-studies" className="mb-6 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> All stories
            </Link>
            {isDraft && (
              <Alert className="mb-8">
                <AlertTitle>Draft, not approved</AlertTitle>
                <AlertDescription>This story has not been published. It is hidden from search engines and the stories list.</AlertDescription>
              </Alert>
            )}
            <h2 className="mb-3 font-display text-2xl font-semibold">The challenge</h2>
            <p className="mb-8 leading-relaxed">{study.challenge}</p>
            <h2 className="mb-3 font-display text-2xl font-semibold">What they did</h2>
            <ul className="mb-8 list-disc space-y-2 pl-6">{study.whatTheyDid.map((step) => <li key={step}>{step}</li>)}</ul>
            <h2 className="mb-3 font-display text-2xl font-semibold">Results</h2>
            <dl className="mb-8 grid gap-4 sm:grid-cols-2">
              {study.results.map((r) => (
                <div key={r.label} className="rounded-xl border p-4">
                  <dt className="text-sm text-muted-foreground">{r.label}</dt>
                  <dd className="mt-1 font-display text-2xl font-semibold">{r.value}</dd>
                  <dd className="mt-1 text-xs text-muted-foreground">{r.source}, {r.period}</dd>
                </div>
              ))}
            </dl>
            {study.quote && (
              <figure className="mb-8 rounded-xl border bg-muted/30 p-6">
                <blockquote className="text-lg">“{study.quote.text}”</blockquote>
                <figcaption className="mt-3 text-sm text-muted-foreground">{study.quote.speaker}, {study.quote.role}</figcaption>
              </figure>
            )}
            <Button asChild><Link to="/auth?tab=signup">Create your event</Link></Button>
          </div>
        </article>
      </main>
      <Footer />
    </div>
  );
};

export default CaseStudyArticle;
