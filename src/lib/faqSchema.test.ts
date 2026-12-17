import { describe, expect, it } from "vitest";
import { buildFaqJsonLd } from "./faqSchema";

type FaqJson = { "@type": string; mainEntity: unknown[] };

describe("buildFaqJsonLd", () => {
  it("builds a FAQPage with one Question per item", () => {
    const json = buildFaqJsonLd([{ question: " How? ", answer: " Like this. " }, { question: "Why?", answer: "Because." }]) as FaqJson;
    expect(json["@type"]).toBe("FAQPage");
    expect(json.mainEntity).toHaveLength(2);
    expect(json.mainEntity[0]).toEqual({ "@type": "Question", name: "How?", acceptedAnswer: { "@type": "Answer", text: "Like this." } });
  });
  it("drops incomplete items and returns null when nothing is left", () => {
    expect(buildFaqJsonLd([{ question: "Q", answer: "  " }, { question: "", answer: "A" }])).toBeNull();
    expect(buildFaqJsonLd([])).toBeNull();
  });
});
