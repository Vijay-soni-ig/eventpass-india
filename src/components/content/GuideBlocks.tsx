import type { GuideBlock } from "@/content/guides";

const Block = ({ block }: { block: GuideBlock }) => {
  switch (block.type) {
    case "h2":
      return <h2 className="mt-10 mb-3 font-display text-2xl font-semibold text-foreground">{block.text}</h2>;
    case "h3":
      return <h3 className="mt-6 mb-2 font-display text-xl font-semibold text-foreground">{block.text}</h3>;
    case "p":
      return <p className="mb-4 leading-relaxed text-foreground">{block.text}</p>;
    case "ul":
      return (
        <ul className="mb-4 list-disc space-y-2 pl-6 text-foreground">
          {block.items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      );
    case "ol":
      return (
        <ol className="mb-4 list-decimal space-y-2 pl-6 text-foreground">
          {block.items.map((item) => <li key={item}>{item}</li>)}
        </ol>
      );
    case "callout":
      return <p className="my-6 rounded-lg border bg-muted/40 p-4 text-sm text-muted-foreground">{block.text}</p>;
  }
};

/** Renders the structured body shared by guides and help articles. */
export const GuideBlocks = ({ blocks }: { blocks: GuideBlock[] }) => (
  <>
    {blocks.map((block, index) => <Block key={index} block={block} />)}
  </>
);
