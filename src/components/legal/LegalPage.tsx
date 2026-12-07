import type { ReactNode } from "react";
import { MarketingHero } from "@/components/layout/MarketingHero";
import SeoHead from "@/components/SeoHead";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import { LEGAL_LAST_UPDATED } from "@/lib/legalEntity";

interface Props {
  title: string;
  seoTitle: string;
  description: string;
  canonicalUrl: string;
  children: ReactNode;
}

/** Shared frame for the text-based legal pages so they look and read the same. */
export function LegalPage({ title, seoTitle, description, canonicalUrl, children }: Props) {
  return (
    <div className="min-h-screen bg-background">
      <SeoHead title={seoTitle} description={description} canonicalUrl={canonicalUrl} />
      <Header />
      <main>
        <MarketingHero eyebrow="Legal" title={title} description={`Last updated: ${LEGAL_LAST_UPDATED}`} />
        <section className="section-padding">
          <div className="container mx-auto">
            <div className="max-w-3xl mx-auto prose prose-neutral dark:prose-invert">{children}</div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
