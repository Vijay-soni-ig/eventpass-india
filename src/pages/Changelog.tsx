import { ExternalLink } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { CHANGELOG } from "@/content/changelog";
import { STATUS_PAGE_URL } from "@/lib/statusPage";

const formatDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });

const Changelog = () => (
  <div className="min-h-screen bg-background">
    <SeoHead
      title="What's new | ExhibitTix"
      description="A dated list of what has changed on ExhibitTix for organizers, exhibitors and visitors."
      canonicalUrl="/changelog"
    />
    <Header />
    <main>
      <MarketingHero eyebrow="Changelog" title="What's new on ExhibitTix" description="Recent changes, newest first.">
        {STATUS_PAGE_URL && (
          <Button asChild variant="secondary">
            <a href={STATUS_PAGE_URL} target="_blank" rel="noreferrer">
              Check service status <ExternalLink className="ml-2 h-4 w-4" aria-hidden="true" />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </Button>
        )}
      </MarketingHero>
      <section className="section-padding">
        <div className="container mx-auto max-w-3xl">
          <ol className="space-y-10">
            {CHANGELOG.map((entry) => (
              <li key={`${entry.date}-${entry.title}`} className="border-l-2 border-border pl-6">
                <time dateTime={entry.date} className="text-sm text-muted-foreground">{formatDate(entry.date)}</time>
                <h2 className="mt-1 font-display text-xl font-semibold">{entry.title}</h2>
                <ul className="mt-3 list-disc space-y-2 pl-5 text-foreground">
                  {entry.items.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </main>
    <Footer />
  </div>
);

export default Changelog;
