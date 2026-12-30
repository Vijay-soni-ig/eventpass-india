import { usedText, type UsageRow } from "@/lib/planUsage";
import { cn } from "@/lib/utils";

/** Used against allowed, one line each. Orange from 80%. */
export function UsageList({ rows }: { rows: UsageRow[] }) {
  return (
    <ul className="grid gap-x-10 gap-y-4 sm:grid-cols-2">
      {rows.map((r) => (
        <li key={r.label} className="space-y-1.5 text-sm">
          <div className="flex justify-between gap-3">
            <span className="min-w-0 text-muted-foreground">{r.label}{r.event && <span className="block truncate text-xs">{r.event.title}</span>}</span>
            <span className={cn("shrink-0 font-medium", r.runningOut && "text-warning-ink")}>{usedText(r)}</span>
          </div>
          {r.limit !== null && r.limit > 0 && (
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${r.label} used`} aria-valuemin={0} aria-valuemax={r.limit} aria-valuenow={Math.min(r.used, r.limit)}>
              <div className={cn("h-full rounded-full", r.runningOut ? "bg-warning" : "bg-primary")} style={{ width: `${Math.min(100, (r.used / r.limit) * 100)}%` }} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
