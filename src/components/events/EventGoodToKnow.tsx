import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FaqList, type FaqListItem } from "@/components/ui/faq-list";

/**
 * What a visitor checks before paying, in one folded list: the refund policy first, then the organizer's
 * questions and answers, then the terms. Renders nothing when the event has none of them. Arriving through a
 * link to this section (the refunds line at the top of the page) opens the refund policy.
 */
export function EventGoodToKnow({ refundPolicy, faqs, terms, id = "good-to-know" }: {
  refundPolicy?: string | null;
  faqs?: Array<{ question: string; answer: string }>;
  terms?: string | null;
  id?: string;
}) {
  const hasRefunds = Boolean(refundPolicy?.trim());
  const [open, setOpen] = useState("");
  useEffect(() => {
    if (!hasRefunds) return;
    const openOnArrival = () => { if (window.location.hash === `#${id}`) setOpen("faq-0"); };
    openOnArrival();
    window.addEventListener("hashchange", openOnArrival);
    return () => window.removeEventListener("hashchange", openOnArrival);
  }, [hasRefunds, id]);

  const items: FaqListItem[] = [
    ...(hasRefunds ? [{ question: "Refunds and cancellation", answer: refundPolicy!.trim() }] : []),
    ...(faqs ?? []).filter((faq) => faq.question.trim() && faq.answer.trim()),
    ...(terms?.trim() ? [{ question: "Terms", answer: terms.trim() }] : []),
  ];
  if (items.length === 0) return null;
  return (
    <Card id={id} className="scroll-mt-44 short:scroll-mt-4">
      <CardHeader><CardTitle as="h2">Good to know</CardTitle></CardHeader>
      <CardContent><FaqList items={items} value={open} onValueChange={setOpen} /></CardContent>
    </Card>
  );
}
