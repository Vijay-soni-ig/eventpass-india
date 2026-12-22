/**
 * Turns a rendered built-in legal page into the text format of lib/siteMarkdown, so the admin editor can start from
 * what visitors see. Only headings, paragraphs, bullets, bold and links carry over; icons and layout are dropped.
 */
const clean = (text: string) => text.replace(/\s+/g, " ");

function inline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return clean(node.textContent ?? "");
  if (!(node instanceof Element)) return "";
  const text = Array.from(node.childNodes).map(inline).join("");
  if (!text.trim()) return text;
  if (node.tagName === "STRONG" || node.tagName === "B") return `**${text.trim()}**`;
  const href = node.tagName === "A" ? node.getAttribute("href") ?? "" : "";
  return /^(https?:\/\/|\/(?!\/))/i.test(href) ? `[${text.trim()}](${href})` : text;
}

function bullets(item: Element): string[] {
  const paragraphs = Array.from(item.querySelectorAll("p"));
  const own = paragraphs.length > 0
    ? paragraphs.map((p) => inline(p).trim()).join(": ")
    : Array.from(item.childNodes).filter((n) => !(n instanceof Element && n.tagName === "UL")).map(inline).join("");
  const nested = Array.from(item.children).filter((c) => c.tagName === "UL").flatMap((ul) => Array.from(ul.children).flatMap(bullets));
  return [`- ${clean(own).trim().replace(/^•\s*/, "")}`, ...nested];
}

export function htmlToSiteMarkdown(root: Element): string {
  const blocks: string[] = [];
  const walk = (element: Element) => {
    for (const child of Array.from(element.children)) {
      const tag = child.tagName;
      const text = () => clean(inline(child)).trim();
      if (tag === "H1" || tag === "H2") blocks.push(`## ${text()}`);
      else if (tag === "H3" || tag === "H4") blocks.push(`### ${text()}`);
      else if (tag === "P") blocks.push(text());
      else if (tag === "UL" || tag === "OL") blocks.push(Array.from(child.children).flatMap(bullets).join("\n"));
      else walk(child);
    }
  };
  walk(root);
  return blocks.filter(Boolean).join("\n\n");
}
