import { Link } from "react-router-dom";
import { parseSiteMarkdown, type Inline } from "@/lib/siteMarkdown";

function renderInline(items: Inline[]) {
  return items.map((item, i) => {
    if (item.kind === "bold") return <strong key={i}>{item.text}</strong>;
    if (item.kind === "link") {
      return item.href.startsWith("/")
        ? <Link key={i} to={item.href}>{item.text}</Link>
        : <a key={i} href={item.href} target="_blank" rel="noopener noreferrer">{item.text}</a>;
    }
    return <span key={i}>{item.text}</span>;
  });
}

/** Renders admin-written page text with the safe subset in lib/siteMarkdown. */
export function SiteMarkdown({ body }: { body: string }) {
  return (
    <>
      {parseSiteMarkdown(body).map((block, i) => {
        if (block.kind === "h2") return <h2 key={i}>{renderInline(block.inline)}</h2>;
        if (block.kind === "h3") return <h3 key={i}>{renderInline(block.inline)}</h3>;
        if (block.kind === "ul") return <ul key={i}>{block.items.map((item, j) => <li key={j}>{renderInline(item)}</li>)}</ul>;
        return <p key={i}>{renderInline(block.inline)}</p>;
      })}
    </>
  );
}
