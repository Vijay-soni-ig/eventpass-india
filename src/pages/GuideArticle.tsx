import { Link, useParams } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import StructuredData from "@/components/StructuredData";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { buildFaqJsonLd } from "@/lib/faqSchema";
import { buildGuideJsonLd, findGuide, guidePath, guideReadingMinutes } from "@/lib/guides";
import type { GuideBlock } from "@/content/guides";
import NotFound from "./NotFound";

const Block = ({ block }: { block: GuideBlock }) => {
  switch (block.type) {
    case "h2":
      return <h2 className="mt-10 mb-3 font-display text-2xl font-semibold text-foreground">{block.text}</h2>;
    case "h3":
      return <h3 className="mt-6 mb-2 font-display text-xl font-semibold text-foreground">{block.text}</h3>;
    case "p":
      return <p className="mb-4 leading-relaxed text-foreground">{block.text}</p>;
    case "ul":
      return (
        <ul className="mb-4 list-disc space-y-2 pl-6 text-foreground">
          {block.items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      );
    case "ol":
      return (
        <ol className="mb-4 list-decimal space-y-2 pl-6 text-foreground">
          {block.items.map((item) => <li key={item}>{item}</li>)}
        </ol>
      );
    case "callout":
      return <p className="my-6 rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">{block.text}</p>;
  }
};

const GuideArticle = () => {
  const { slug } = useParams();
  const guide = findGuide(slug);
  if (!guide) return <NotFound />;

  const isDraft = guide.status === "draft";
  const faqJsonLd = isDraft ? null : buildFaqJsonLd(guide.faqs ?? []);

  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title={`${guide.title} | ExhibitTix`}
        description={guide.description}
        canonicalUrl={guidePath(guide.slug)}
        ogType="article"
        robots={isDraft ? "noindex,nofollow" : undefined}
      />
      {!isDraft && <StructuredData id="guide-article" data={buildGuideJsonLd(guide)} />}
      {faqJsonLd && <StructuredData id="guide-faq" data={faqJsonLd} />}
      <Header />
      <main>
        <MarketingHero
          align="left"
          eyebrow={guide.category}
          title={guide.title}
          description={`${guideReadingMinutes(guide)} min read · Updated ${new Date(guide.updatedOn).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}`}
        />
        <article className="section-padding">
          <div className="container mx-auto max-w-3xl">
            <Link to="/guides" className="mb-6 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> All guides
            </Link>
            {isDraft && (
              <Alert className="mb-8">
                <AlertTitle>Draft for review</AlertTitle>
                <AlertDescription>This guide has not been published. It is hidden from search engines and from the guides list.</AlertDescription>
              </Alert>
            )}
            {guide.blocks.map((block, index) => <Block key={index} block={block} />)}

            {guide.faqs && guide.faqs.length > 0 && (
              <section aria-labelledby="guide-faq-heading">
                <h2 id="guide-faq-heading" className="mt-10 mb-3 font-display text-2xl font-semibold">Common questions</h2>
                <dl className="space-y-4">
                  {guide.faqs.map((faq) => (
                    <div key={faq.question}>
                      <dt className="font-medium">{faq.question}</dt>
                      <dd className="mt-1 text-muted-foreground">{faq.answer}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            <aside className="mt-12 rounded-xl border bg-muted/30 p-6" aria-labelledby="guide-next-heading">
              <h2 id="guide-next-heading" className="font-display text-lg font-semibold">Ready to run your event?</h2>
              <p className="mt-1 text-sm text-muted-foreground">Create your event, set up tickets and stalls, and start selling.</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Button asChild><Link to="/auth?tab=signup">Create your event</Link></Button>
                {guide.related?.map((link) => (
                  <Button key={link.to} asChild variant="outline"><Link to={link.to}>{link.label}</Link></Button>
                ))}
              </div>
            </aside>
          </div>
        </article>
      </main>
      <Footer />
    </div>
  );
};

export default GuideArticle;
