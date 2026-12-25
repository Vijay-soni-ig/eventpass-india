import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FaqList, type FaqListItem } from "@/components/ui/faq-list";

/**
 * What a visitor checks before paying, in one folded list: the refund policy first, then the organizer's
 * questions and answers, then the terms. Renders nothing when the event has none of them.
 */
export function EventGoodToKnow({ refundPolicy, faqs, terms, id = "good-to-know" }: {
  refundPolicy?: string | null;
  faqs?: Array<{ question: string; answer: string }>;
  terms?: string | null;
  id?: string;
}) {
  const items: FaqListItem[] = [
    ...(refundPolicy?.trim() ? [{ question: "Refunds and cancellation", answer: refundPolicy.trim() }] : []),
    ...(faqs ?? []).filter((faq) => faq.question.trim() && faq.answer.trim()),
    ...(terms?.trim() ? [{ question: "Terms", answer: terms.trim() }] : []),
  ];
  if (items.length === 0) return null;
  return (
    <Card id={id} className="scroll-mt-44">
      <CardHeader><CardTitle as="h2">Good to know</CardTitle></CardHeader>
      <CardContent><FaqList items={items} /></CardContent>
    </Card>
  );
}
