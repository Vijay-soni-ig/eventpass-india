/**
 * A tiny, safe text format for the legal pages an admin edits: "## Heading", "### Subheading", "- bullet",
 * blank line between paragraphs, **bold**, and [text](link). Nothing is ever rendered as HTML; a link is only
 * kept when it starts with http://, https:// or "/".
 */
export type Inline = { kind: "text"; text: string } | { kind: "bold"; text: string } | { kind: "link"; text: string; href: string };
export type Block =
  | { kind: "h2" | "h3" | "p"; inline: Inline[] }
  | { kind: "ul"; items: Inline[][] };

const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;

export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const match of source.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ kind: "text", text: source.slice(last, index) });
    if (match[1] !== undefined) {
      out.push({ kind: "bold", text: match[1] });
    } else if (/^(https?:\/\/|\/(?!\/))/i.test(match[3])) {
      out.push({ kind: "link", text: match[2], href: match[3] });
    } else {
      out.push({ kind: "text", text: match[2] });
    }
    last = index + match[0].length;
  }
  if (last < source.length) out.push({ kind: "text", text: source.slice(last) });
  return out;
}

export function parseSiteMarkdown(body: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: Inline[][] | null = null;
  const flushParagraph = () => { if (paragraph.length) { blocks.push({ kind: "p", inline: parseInline(paragraph.join(" ")) }); paragraph = []; } };
  const flushList = () => { if (list) { blocks.push({ kind: "ul", items: list }); list = null; } };

  for (const raw of body.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line === "") { flushParagraph(); flushList(); continue; }
    const heading = /^(#{2,3})\s+(.+)$/.exec(line);
    if (heading) { flushParagraph(); flushList(); blocks.push({ kind: heading[1].length === 2 ? "h2" : "h3", inline: parseInline(heading[2]) }); continue; }
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (bullet) { flushParagraph(); (list ??= []).push(parseInline(bullet[1])); continue; }
    flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  return blocks;
}
