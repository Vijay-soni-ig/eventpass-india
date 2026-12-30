import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

export interface PhoneListItem {
  key: string;
  title: string;
  /** What people look for at a glance, at the end of the first line: an amount, or a badge that needs notice. */
  aside?: ReactNode;
  /** Second line: who or what it is about. */
  about?: ReactNode;
  /** Third line: the key facts. Empty ones are left out. */
  facts?: Array<string | null | undefined | false>;
  /** Where the row opens. Without it the row is plain text. */
  to?: string;
  onOpen?: () => void;
  /** A button of its own under the lines, e.g. Refund. Only for a row that does not open. */
  action?: ReactNode;
}

function Lines({ item, opens }: { item: PhoneListItem; opens: boolean }) {
  const facts = (item.facts ?? []).filter(Boolean).join(" · ");
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 break-words font-medium text-foreground">{item.title}</span>
          {item.aside && <span className="shrink-0 text-right text-sm font-medium text-foreground">{item.aside}</span>}
        </span>
        {item.about && <span className="mt-0.5 block truncate text-sm text-muted-foreground">{item.about}</span>}
        {facts && <span className="mt-0.5 block text-sm text-muted-foreground">{facts}</span>}
      </span>
      {opens && <ChevronRight className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
    </>
  );
}

/** A list on a phone: three lines for each row, press to open. The computer keeps its table (see `useIsMobile`). */
export function PhoneList({ label, items }: { label: string; items: PhoneListItem[] }) {
  const row = "flex w-full items-start gap-2 px-4 py-3 text-left transition-colors hover:bg-secondary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  return (
    <ul aria-label={label} className="divide-y divide-border">
      {items.map((item) => (
        <li key={item.key}>
          {item.to ? (
            <Link to={item.to} className={row}><Lines item={item} opens /></Link>
          ) : item.onOpen ? (
            <button type="button" onClick={item.onOpen} className={row}><Lines item={item} opens /></button>
          ) : (
            <div className="px-4 py-3">
              <div className="flex items-start gap-2"><Lines item={item} opens={false} /></div>
              {item.action && <div className="mt-2">{item.action}</div>}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
