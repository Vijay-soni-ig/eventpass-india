import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Calendar, IndianRupee, Landmark, Wallet } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { ErrorState } from "@/components/ui/error-state";
import { usePlatformDashboard } from "@/hooks/platform/usePlatformAdmin";
import { formatCurrencyCompact } from "@/lib/utils";
import { DateRangeControl, rangeForPreset, type DashboardRange } from "@/components/platform/dashboard/DateRangeControl";
import { KpiCard } from "@/components/platform/dashboard/KpiCard";
import { AttentionRequired } from "@/components/platform/dashboard/AttentionRequired";
import { DashboardSkeleton } from "@/components/platform/dashboard/DashboardSkeleton";

/** What needs doing, then four numbers. Everything else, by subject, is under Reports. */
export default function PlatformDashboard() {
  const [range, setRange] = useState<DashboardRange>(() => rangeForPreset("30d"));

  const { data, isLoading, isFetching, isError, refetch } = usePlatformDashboard({
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    granularity: range.granularity,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Platform dashboard" description="How ExhibitTix is doing today"
        actions={<DateRangeControl range={range} onChange={setRange} onRefresh={() => refetch()} isRefreshing={isFetching} />}
      />

      {isLoading ? (
        <DashboardSkeleton />
      ) : isError || !data ? (
        <ErrorState centered description="Couldn't load platform metrics." onRetry={() => refetch()} />
      ) : (
        <>
          <AttentionRequired items={data.attention} />

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              label="Net revenue"
              value={formatCurrencyCompact(data.kpis.netRevenue.current)}
              changePct={data.kpis.netRevenue.changePct}
              supporting={`after ${formatCurrencyCompact(data.kpis.refunds.current)} refunds`}
              icon={IndianRupee}
              href="/platform/payments"
            />
            <KpiCard
              label="Platform earnings"
              value={formatCurrencyCompact(data.kpis.platformEarnings.current)}
              changePct={data.kpis.platformEarnings.changePct}
              supporting="Fees ExhibitTix keeps"
              icon={Wallet}
              href="/platform/reports?tab=revenue"
            />
            <KpiCard
              label="Active exhibitions"
              value={data.kpis.activeExhibitions.current.toLocaleString("en-IN")}
              supporting={`${data.kpis.activeExhibitions.startingSoon} starting soon`}
              icon={Calendar}
              href="/platform/exhibitions"
            />
            <KpiCard
              label="Organizers"
              value={data.kpis.organizers.total.toLocaleString("en-IN")}
              supporting={`${data.kpis.organizers.active} active`}
              icon={Landmark}
              href="/platform/organizers"
            />
          </div>

          <p className="text-sm">
            <Link to="/platform/reports" className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline-offset-2 hover:underline">
              See all numbers in Reports<ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
