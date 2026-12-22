import { describe, expect, it } from "vitest";
import { htmlToSiteMarkdown } from "./htmlToSiteMarkdown";
import { parseSiteMarkdown } from "./siteMarkdown";

const convert = (html: string) => {
  const root = document.createElement("div");
  root.innerHTML = html;
  return htmlToSiteMarkdown(root);
};

describe("htmlToSiteMarkdown", () => {
  it("keeps headings, paragraphs, bold and links, and drops links the format does not allow", () => {
    expect(convert('<h2>1. About</h2><p>See the\n   <a href="/privacy">Privacy policy</a>, <strong>please</strong>. <a href="mailto:a@b.c">a@b.c</a></p>'))
      .toBe("## 1. About\n\nSee the [Privacy policy](/privacy), **please**. a@b.c");
  });

  it("flattens a nested list into bullets without losing or repeating text", () => {
    const text = convert("<ul><li><strong>Managed:</strong><ul><li>one</li><li>two</li></ul></li><li>last</li></ul>");
    expect(text).toBe("- **Managed:**\n- one\n- two\n- last");
    expect(parseSiteMarkdown(text)).toHaveLength(1);
  });

  it("reads through cards, skips step numbers and typed bullets", () => {
    expect(convert("<div><div><span>1</span><h4>Request</h4><p>Any time</p></div><ol><li><span>1</span><div><p>Find it</p><p>Sign in</p></div></li></ol><ul><li>• Note</li></ul></div>"))
      .toBe("### Request\n\nAny time\n\n- Find it: Sign in\n\n- Note");
  });
});
