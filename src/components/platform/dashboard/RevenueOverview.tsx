import { useState } from "react";
import { TrendChart } from "@/components/ui/trend-chart";
import { EmptyState } from "@/components/ui/empty-state";
import { TrendingUp } from "lucide-react";
import { formatCurrency, formatCurrencyCompact } from "@/lib/utils";

const dayLabel = (day: string) => new Date(day).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

interface RevenuePoint {
  date: string;
  revenue: number;
  transactions: number;
}

export function RevenueOverview({ data }: { data: RevenuePoint[] }) {
  const [mode, setMode] = useState<"revenue" | "transactions">("revenue");

  return (
    <div className="bg-card border border-border rounded-xl p-5 h-full">
      <div className="flex items-center justify-between mb-1">
        <h3 className="font-semibold text-sm">Revenue overview</h3>
        <div className="flex gap-1 bg-muted rounded-md p-0.5">
          {(["revenue", "transactions"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={`min-h-11 text-xs px-3 py-1 rounded transition-colors capitalize md:min-h-0 md:px-2.5 ${
                mode === m ? "bg-card shadow-sm font-medium" : "text-muted-foreground"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground mb-4">Paid transactions across every organizer, for the selected period</p>

      {data.length === 0 ? (
        <EmptyState icon={TrendingUp} title="No revenue in this period" description="Once payments come in for this date range, they'll show up here." />
      ) : (
        <TrendChart
          caption={`${mode === "revenue" ? "Revenue" : "Transactions"} by day`}
          kind={mode === "revenue" ? "area" : "columns"}
          height={260}
          labels={data.map((point) => dayLabel(point.date))}
          series={[mode === "revenue"
            ? { name: "Revenue", values: data.map((point) => point.revenue), format: formatCurrency }
            : { name: "Transactions", values: data.map((point) => point.transactions) }]}
          axisFormat={mode === "revenue" ? formatCurrencyCompact : undefined}
        />
      )}
    </div>
  );
}
