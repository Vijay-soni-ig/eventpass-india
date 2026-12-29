import type { ReactNode } from "react";

/** Names with a bar and a number each. The number is always written out, so nothing depends on the bar or its colour. */
export function RankBars({ rows }: { rows: Array<{ key: string; name: ReactNode; value: number; text: string; color?: string }> }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="space-y-4">
      {rows.map((row) => (
        <li key={row.key}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-medium">{row.name}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{row.text}</span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            {row.value > 0 && <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (row.value / max) * 100)}%`, background: row.color }} />}
          </div>
        </li>
      ))}
    </ul>
  );
}
