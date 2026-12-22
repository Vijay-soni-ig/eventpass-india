import { FaqList } from "@/components/ui/faq-list";

interface FAQItem {
  id: string;
  question: string;
  answer: string;
}

// Phase 25 — organizer-entered FAQ (ExhibitionFAQ), reusing the exact same
// Accordion pattern already established for ContactUs.tsx/HelpCenter.tsx
// (single-open, same card styling) rather than inventing another pattern.
// Renders nothing if the organizer hasn't added any FAQs.
export function EventFAQ({ faqs }: { faqs: FAQItem[] | undefined }) {
  const items = faqs ?? [];
  if (items.length === 0) return null;

  return (
    <div>
      <h2 className="font-display text-xl font-semibold mb-4">Frequently asked questions</h2>
      <FaqList items={items} />
    </div>
  );
}
