import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FaqList, type FaqListItem } from "@/components/ui/faq-list";

/** Questions shown before "See all". */
const FIRST = 4;

/**
 * What a visitor checks before paying: the short facts (age, language, refunds), then in one folded list the refund
 * policy, the organizer's questions and answers, and the terms. Renders nothing when the event has none of them.
 * Arriving through a link to this section opens the refund policy.
 */
export function EventGoodToKnow({ facts = [], refundPolicy, faqs, terms, id = "good-to-know" }: {
  facts?: Array<{ label: string; value: string }>;
  refundPolicy?: string | null;
  faqs?: Array<{ question: string; answer: string }>;
  terms?: string | null;
  id?: string;
}) {
  const hasRefunds = Boolean(refundPolicy?.trim());
  const [open, setOpen] = useState("");
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!hasRefunds) return;
    const openOnArrival = () => { if (window.location.hash === `#${id}`) setOpen("faq-0"); };
    openOnArrival();
    window.addEventListener("hashchange", openOnArrival);
    return () => window.removeEventListener("hashchange", openOnArrival);
  }, [hasRefunds, id]);

  const items: FaqListItem[] = [
    ...(hasRefunds ? [{ question: "Refund policy", answer: refundPolicy!.trim() }] : []),
    ...(faqs ?? []).filter((faq) => faq.question.trim() && faq.answer.trim()),
    ...(terms?.trim() ? [{ question: "Terms", answer: terms.trim() }] : []),
  ];
  // One more is not worth a button.
  const long = items.length > FIRST + 1;
  if (items.length === 0 && facts.length === 0) return null;
  return (
    <Card id={id} className="scroll-mt-44 short:scroll-mt-4">
      <CardHeader><CardTitle as="h2">Good to know</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {facts.length > 0 && (
          <dl className="divide-y" data-testid="event-glance">
            {facts.map((fact) => (
              <div key={fact.label} className="flex items-baseline justify-between gap-4 py-3 first:pt-0">
                <dt className="shrink-0 text-muted-foreground">{fact.label}</dt>
                <dd className="min-w-0 break-words text-right font-medium">{fact.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <FaqList plain className={facts.length > 0 ? "border-t" : undefined} items={all || !long ? items : items.slice(0, FIRST)} value={open} onValueChange={setOpen} />
        {long && <Button type="button" variant="outline" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer questions" : `See all ${items.length} questions and terms`}</Button>}
      </CardContent>
    </Card>
  );
}
