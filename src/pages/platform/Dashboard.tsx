import { useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { DollarSign, Receipt, Wallet, Calendar, Landmark, Store, Users } from "lucide-react";
import { ErrorState } from "@/components/ui/error-state";
import { usePlatformDashboard } from "@/hooks/platform/usePlatformAdmin";
import { formatCurrencyCompact } from "@/lib/utils";
import { DateRangeControl, rangeForPreset, type DashboardRange } from "@/components/platform/dashboard/DateRangeControl";
import { KpiCard } from "@/components/platform/dashboard/KpiCard";
import { RevenueOverview } from "@/components/platform/dashboard/RevenueOverview";
import { PlatformActivity } from "@/components/platform/dashboard/PlatformActivity";
import { ExhibitionPerformance } from "@/components/platform/dashboard/ExhibitionPerformance";
import { TopExhibitionsTable } from "@/components/platform/dashboard/TopExhibitionsTable";
import { TopOrganizersTable } from "@/components/platform/dashboard/TopOrganizersTable";
import { SubscriptionHealth } from "@/components/platform/dashboard/SubscriptionHealth";
import { AttentionRequired } from "@/components/platform/dashboard/AttentionRequired";
import { RecentActivityFeed } from "@/components/platform/dashboard/RecentActivityFeed";
import { QuickActions } from "@/components/platform/dashboard/QuickActions";
import { PlatformHealth } from "@/components/platform/dashboard/PlatformHealth";
import { DashboardSkeleton } from "@/components/platform/dashboard/DashboardSkeleton";
import { PersonalizationPerformance } from "@/components/platform/dashboard/PersonalizationPerformance";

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
        title="Platform dashboard" description="Cross-tenant overview of the entire ExhibitTix platform"
        actions={
          <>
            <DateRangeControl range={range} onChange={setRange} onRefresh={() => refetch()} isRefreshing={isFetching} />
          </>
        }
      />

      {isLoading ? (
        <DashboardSkeleton />
      ) : isError || !data ? (
        <ErrorState centered description="Couldn't load platform metrics." onRetry={() => refetch()} />
      ) : (
        <>
          <AttentionRequired items={data.attention} />

          <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
            <KpiCard
              label="Net revenue"
              value={formatCurrencyCompact(data.kpis.netRevenue.current)}
              changePct={data.kpis.netRevenue.changePct}
              supporting={`Gross ${formatCurrencyCompact(data.kpis.grossRevenue.current)} · refunds ${formatCurrencyCompact(data.kpis.refunds.current)}`}
              icon={DollarSign}
              href="/platform/payments"
            />
            <KpiCard
              label="Platform earnings"
              value={formatCurrencyCompact(data.kpis.platformEarnings.current)}
              changePct={data.kpis.platformEarnings.changePct}
              supporting="Fees ExhibitTix keeps"
              icon={Wallet}
              href="/platform/payments"
            />
            <KpiCard
              label="Transactions"
              value={data.kpis.transactions.current.toLocaleString("en-IN")}
              changePct={data.kpis.transactions.changePct}
              supporting="vs previous period"
              icon={Receipt}
              href="/platform/payments"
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
            <KpiCard
              label="Exhibitors"
              value={data.kpis.exhibitors.total.toLocaleString("en-IN")}
              supporting={`+${data.kpis.exhibitors.newInPeriod} this period`}
              icon={Store}
              href="/platform/exhibitors"
            />
            <KpiCard
              label="Visitors"
              value={data.kpis.visitors.current.toLocaleString("en-IN")}
              changePct={data.kpis.visitors.changePct}
              supporting="vs previous period"
              icon={Users}
              href="/platform/visitors"
            />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <RevenueOverview data={data.revenueSeries} />
            <PlatformActivity data={data.activityBreakdown} />
          </div>

          <ExhibitionPerformance breakdown={data.exhibitionBreakdown} />

          <PersonalizationPerformance from={range.from.toISOString()} to={range.to.toISOString()} />

          <TopExhibitionsTable exhibitions={data.topExhibitions} />

          <TopOrganizersTable organizers={data.topOrganizers} />

          <SubscriptionHealth summary={data.subscriptions} />

          <RecentActivityFeed entries={data.recentActivity.slice(0, 10)} />

          <QuickActions />

          <PlatformHealth activeOrganizers={data.kpis.organizers.active} activeExhibitions={data.kpis.activeExhibitions.current} />
        </>
      )}
    </div>
  );
}
