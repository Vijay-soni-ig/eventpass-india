/**
 * schema.org FAQPage markup for a page that already shows these exact questions and answers.
 * Search engines only accept FAQ markup that matches visible content, so a page must pass the same
 * items it renders and never a different or longer copy. Items with an empty question or answer are
 * dropped; with none left there is no markup at all.
 */
export type FaqItem = { question: string; answer: string };

export function buildFaqJsonLd(items: FaqItem[]): Record<string, unknown> | null {
  const entries = items
    .map((item) => ({ question: item.question.trim(), answer: item.answer.trim() }))
    .filter((item) => item.question && item.answer);
  if (entries.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: entries.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
}
