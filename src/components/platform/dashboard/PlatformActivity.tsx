import { RankBars } from "@/components/ui/rank-bars";
import { EmptyState } from "@/components/ui/empty-state";
import { Activity } from "lucide-react";

interface ActivityBreakdown {
  newOrganizers: number;
  newExhibitions: number;
  newExhibitors: number;
  newVisitors: number;
}

export function PlatformActivity({ data }: { data: ActivityBreakdown }) {
  const rows = [
    { label: "New organizers", value: data.newOrganizers },
    { label: "New exhibitions", value: data.newExhibitions },
    { label: "New exhibitors", value: data.newExhibitors },
    { label: "New visitors", value: data.newVisitors },
  ];
  const total = rows.reduce((s, r) => s + r.value, 0);

  return (
    <div className="bg-card border border-border rounded-xl p-5 h-full">
      <h3 className="font-semibold text-sm mb-1">Platform activity</h3>
      <p className="text-xs text-muted-foreground mb-4">New signups and listings created within the selected period</p>

      {total === 0 ? (
        <EmptyState icon={Activity} title="No new activity in this period" />
      ) : (
        <RankBars rows={rows.map((row) => ({ key: row.label, name: row.label, value: row.value, text: row.value.toLocaleString("en-IN") }))} />
      )}
    </div>
  );
}
