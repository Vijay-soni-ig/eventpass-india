import { Link } from "react-router-dom";
import { ArrowRight, Calendar } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { RankBars } from "@/components/ui/rank-bars";

const STATUS_COLORS: Record<string, string> = {
  live: "hsl(var(--success))",
  draft: "hsl(var(--muted-foreground))",
  paused: "hsl(var(--warning))",
  completed: "hsl(var(--primary))",
  cancelled: "hsl(var(--destructive))",
};

const STATUS_LABELS: Record<string, string> = {
  live: "Live",
  draft: "Draft",
  paused: "Paused",
  completed: "Completed",
  cancelled: "Cancelled",
};

interface StatusRow {
  status: string;
  count: number;
}

export function ExhibitionPerformance({ breakdown }: { breakdown: StatusRow[] }) {
  const total = breakdown.reduce((s, r) => s + r.count, 0);

  return (
    <div className="bg-card border border-border rounded-xl p-5">
      <div className="flex items-center justify-between mb-1">
        <h3 className="font-semibold text-sm">Exhibition performance</h3>
        <Button asChild variant="ghost" size="sm" className="h-11 md:h-7 text-xs text-primary">
          <Link to="/platform/exhibitions">
            View all <ArrowRight className="w-3 h-3 ml-1" />
          </Link>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground mb-4">Current status across every exhibition on the platform</p>

      {total === 0 ? (
        <EmptyState
          icon={Calendar}
          title="No exhibitions have been created yet"
          description="Once organizers publish exhibitions, performance data will appear here."
        />
      ) : (
        <RankBars
          rows={breakdown.map((row) => ({
            key: row.status,
            name: STATUS_LABELS[row.status] ?? row.status,
            value: row.count,
            text: row.count.toLocaleString("en-IN"),
            color: STATUS_COLORS[row.status],
          }))}
        />
      )}
    </div>
  );
}
