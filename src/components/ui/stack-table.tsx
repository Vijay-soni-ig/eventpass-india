import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Copies each column header's text onto the matching body cells as `data-label`
 * so the phone layout (see `table[data-stack]` in index.css) can show
 * "label: value" cards instead of a sideways-scrolling grid.
 */
function labelCells(table: HTMLTableElement) {
  const headRow = table.tHead?.rows[table.tHead.rows.length - 1];
  if (!headRow) return;
  const labels: string[] = [];
  for (const th of Array.from(headRow.cells)) {
    const text = (th.textContent ?? "").replace(/\s+/g, " ").trim();
    for (let i = 0; i < th.colSpan; i += 1) labels.push(text);
  }
  for (const body of Array.from(table.tBodies)) {
    for (const row of Array.from(body.rows)) {
      let col = 0;
      for (const cell of Array.from(row.cells)) {
        const label = cell.colSpan > 1 ? "" : (labels[col] ?? "");
        if (label) {
          if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
        } else if (cell.hasAttribute("data-label")) {
          cell.removeAttribute("data-label");
        }
        col += cell.colSpan;
      }
    }
  }
}

export interface StackTableProps extends React.HTMLAttributes<HTMLTableElement> {
  /** Set false for dense matrices that should keep scrolling sideways on phones. */
  stackOnMobile?: boolean;
}

const StackTable = React.forwardRef<HTMLTableElement, StackTableProps>(
  ({ className, stackOnMobile = true, ...props }, ref) => {
    const inner = React.useRef<HTMLTableElement>(null);
    React.useImperativeHandle(ref, () => inner.current as HTMLTableElement);

    React.useEffect(() => {
      const table = inner.current;
      if (!table || !stackOnMobile) return undefined;
      labelCells(table);
      const observer = new MutationObserver(() => labelCells(table));
      // childList only: setting attributes in labelCells must not retrigger us.
      observer.observe(table, { childList: true, subtree: true, characterData: true });
      return () => observer.disconnect();
    }, [stackOnMobile]);

    return (
      <table
        ref={inner}
        data-stack={stackOnMobile ? "true" : undefined}
        className={cn("w-full caption-bottom text-sm", className)}
        {...props}
      />
    );
  },
);
StackTable.displayName = "StackTable";

export { StackTable };
