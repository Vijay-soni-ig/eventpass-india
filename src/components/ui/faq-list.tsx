import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { cn } from "@/lib/utils";

export interface FaqListItem {
  question: string;
  answer: string;
}

interface FaqListProps {
  items: FaqListItem[];
  className?: string;
  /** Which item is open (`faq-<index>`), when the page controls it; empty string for none. */
  value?: string;
  onValueChange?: (value: string) => void;
  /** Rows with a line between them instead of a card each, for a list that already sits in a card. */
  plain?: boolean;
}

/**
 * The one way to show questions and answers anywhere on the site (Help centre, Contact, Pricing,
 * Organizers, guides, city landing pages, event pages): one card per question, one open at a time.
 */
export function FaqList({ items, className, value, onValueChange, plain = false }: FaqListProps) {
  if (items.length === 0) return null;
  return (
    <Accordion type="single" collapsible {...(value !== undefined ? { value, onValueChange } : {})} className={cn(!plain && "space-y-3", className)}>
      {items.map((item, index) => (
        <AccordionItem
          key={`${index}-${item.question}`}
          value={`faq-${index}`}
          className={plain ? "last:border-b-0" : "rounded-xl border bg-card px-4 shadow-sm transition-colors data-[state=open]:border-primary/40 motion-reduce:transition-none sm:px-5"}
        >
          <AccordionTrigger className="min-h-11 py-4 text-left font-medium hover:no-underline">{item.question}</AccordionTrigger>
          <AccordionContent className="whitespace-pre-line leading-6 text-muted-foreground">{item.answer}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  );
}
