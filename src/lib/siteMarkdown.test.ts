import { describe, expect, it } from "vitest";
import { parseSiteMarkdown, parseInline } from "./siteMarkdown";

describe("parseSiteMarkdown", () => {
  it("builds headings, paragraphs and lists", () => {
    const blocks = parseSiteMarkdown("## One\n\nFirst line\nsecond line\n\n- a\n- b\n\n### Sub");
    expect(blocks.map((b) => b.kind)).toEqual(["h2", "p", "ul", "h3"]);
    expect((blocks[2] as { items: unknown[] }).items).toHaveLength(2);
  });

  it("never turns tags into HTML: they stay plain text", () => {
    const [p] = parseSiteMarkdown("<script>alert(1)</script>");
    expect(p).toEqual({ kind: "p", inline: [{ kind: "text", text: "<script>alert(1)</script>" }] });
  });

  it("keeps only http, https and site links", () => {
    expect(parseInline("[ok](https://example.com) [site](/refund-policy) [bad](javascript:alert(1)) [proto](//evil.com)")
      .filter((i) => i.kind === "link").map((i) => (i as { href: string }).href)).toEqual(["https://example.com", "/refund-policy"]);
    expect(parseInline("[bad](javascript:alert(1))").some((i) => i.kind === "link")).toBe(false);
  });

  it("supports bold", () => {
    expect(parseInline("a **b** c")).toEqual([{ kind: "text", text: "a " }, { kind: "bold", text: "b" }, { kind: "text", text: " c" }]);
  });
});
