import { Link } from "react-router-dom";
import { ArrowRight, BookOpen } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NewsletterSignup } from "@/components/content/NewsletterSignup";
import { guidePath, guideReadingMinutes, publishedGuides } from "@/lib/guides";

const Guides = () => {
  const guides = publishedGuides();
  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title="Guides for event and exhibition organizers | ExhibitTix"
        description="Practical, step-by-step guides for organizers: planning an exhibition, pricing stalls, selling tickets and running the event day."
        canonicalUrl="/guides"
        robots={guides.length > 0 ? undefined : "noindex,follow"}
      />
      <Header />
      <main>
        <MarketingHero
          photo="conference"
          eyebrow="For organizers"
          title="Guides for event organizers"
          description="Practical how-to guides for planning, selling and running exhibitions, trade shows and ticketed events."
        />
        <section className="section-padding">
          <div className="container mx-auto">
            {guides.length === 0 ? (
              <div className="mx-auto max-w-md text-center" role="status">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <BookOpen className="h-6 w-6" aria-hidden="true" />
                </div>
                <h2 className="font-display text-xl font-semibold">Guides are on the way</h2>
                <p className="mt-2 text-muted-foreground">
                  We are writing our first organizer guides. Meanwhile, see how exhibitions work on ExhibitTix.
                </p>
                <Button asChild className="mt-6">
                  <Link to="/how-exhibitions-work">How exhibitions work</Link>
                </Button>
              </div>
            ) : (
              <ul className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                {guides.map((guide) => (
                  <li key={guide.slug}>
                    <Link to={guidePath(guide.slug)} className="block h-full">
                      <Card className="card-premium group h-full">
                        <CardContent className="flex h-full flex-col p-6">
                          <Badge variant="secondary" className="mb-3 w-fit">{guide.category}</Badge>
                          <h2 className="font-display text-lg font-semibold group-hover:text-primary">{guide.title}</h2>
                          <p className="mt-2 flex-1 text-sm text-muted-foreground">{guide.description}</p>
                          <p className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
                            <span>{guideReadingMinutes(guide)} min read</span>
                            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden="true" />
                          </p>
                        </CardContent>
                      </Card>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <NewsletterSignup source="guides" className="relative mx-auto mt-12 max-w-xl rounded-xl border bg-muted/30 p-6" />
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default Guides;
