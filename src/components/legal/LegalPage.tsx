import type { ReactNode } from "react";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { LEGAL_LAST_UPDATED } from "@/lib/legalEntity";
import { useSitePage } from "@/hooks/useSitePage";
import { SiteMarkdown } from "@/components/legal/SiteMarkdown";
import { formatShortDate } from "@/lib/dateFormat";

interface Props {
  title: string;
  seoTitle: string;
  description: string;
  canonicalUrl: string;
  children?: ReactNode;
  /** Set on pages a Super Admin can replace (terms, privacy, refund-policy). */
  slug?: string;
}

/** Shared frame for the text-based legal pages so they look and read the same. */
export function LegalPage({ title, seoTitle, description, canonicalUrl, children, slug }: Props) {
  const custom = useSitePage(slug);
  const customBody = custom.data?.body ?? null;
  return (
    <div className="min-h-screen bg-background">
      <SeoHead title={seoTitle} description={description} canonicalUrl={canonicalUrl} />
      <Header />
      <main>
        <MarketingHero eyebrow="Legal" title={title} description={`Last updated: ${customBody && custom.data?.updatedAt ? formatShortDate(custom.data.updatedAt) : LEGAL_LAST_UPDATED}`} />
        <section className="section-padding">
          <div className="container mx-auto">
            <div className="max-w-3xl mx-auto prose prose-neutral dark:prose-invert">{customBody ? <SiteMarkdown body={customBody} /> : children}</div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
