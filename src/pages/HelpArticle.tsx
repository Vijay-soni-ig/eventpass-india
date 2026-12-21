import { Link, useParams } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { findHelpArticle, helpArticlePath } from "@/content/help";
import { GuideBlocks } from "@/components/content/GuideBlocks";
import NotFound from "./NotFound";

const HelpArticlePage = () => {
  const { slug } = useParams();
  const article = findHelpArticle(slug);
  if (!article) return <NotFound />;
  return (
    <div className="min-h-screen bg-background">
      <SeoHead
        title={`${article.title} | ExhibitTix Help`}
        description={article.description}
        canonicalUrl={helpArticlePath(article.slug)}
      />
      <Header />
      <main>
        <MarketingHero align="left" eyebrow={article.audience === "organizers" ? "Help for organizers" : "Help for exhibitors"} title={article.title} description={article.description} />
        <article className="section-padding">
          <div className="container mx-auto max-w-3xl">
            <Link to="/help" className="mb-6 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Help centre
            </Link>
            <GuideBlocks blocks={article.blocks} />
            <aside className="mt-12 rounded-xl border bg-muted/30 p-6" aria-labelledby="help-more-heading">
              <h2 id="help-more-heading" className="font-display text-lg font-semibold">Still stuck?</h2>
              <p className="mt-1 text-sm text-muted-foreground">Our support team can look at your account and help you directly.</p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Button asChild><Link to="/contact">Contact support</Link></Button>
                {article.related?.map((link) => (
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

export default HelpArticlePage;
