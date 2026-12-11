import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { Link } from "react-router-dom";
import { TrendingUp, Target, Users, Clock, Calendar } from "lucide-react";
import { StatCard } from "@/components/ui/stat-card";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useExhibitorLeadAnalytics } from "@/hooks/exhibitor/useLeads";
import { useEventLeadAnalytics } from "@/hooks/exhibitor/useEventLeads";
import { useParticipations } from "@/hooks/exhibitor/useParticipations";
import { useMyEventParticipations } from "@/hooks/exhibitor/useEventExhibitorParticipations";
import { ApiError, getActiveExhibitorBusinessId } from "@/lib/apiClient";
import { combineLeadAnalytics } from "@/lib/leadAnalytics";
import { formatShortDate } from "@/lib/dateFormat";

const PAGE_TITLE = "Analytics";
const PAGE_DESCRIPTION = "Leads and confirmed participation across your exhibitions and events";

type ConfirmedRow = { key: string; name: string; kind: "Exhibition" | "Event"; city: string | null; startDate: string | null; stall: string };

function dates(startDate: string | null): string {
  return startDate ? formatShortDate(startDate) : "—";
}

export default function Analytics() {
  const analytics = useExhibitorLeadAnalytics();
  const eventAnalytics = useEventLeadAnalytics();
  const participations = useParticipations();
  const eventParticipations = useMyEventParticipations();

  if (analytics.isLoading || eventAnalytics.isLoading || participations.isLoading || eventParticipations.isLoading) {
    return <LoadingState label="Loading analytics..." />;
  }

  if (analytics.error instanceof ApiError && analytics.error.status === 400 && analytics.error.message === "Select an active exhibitor business") {
    return (
      <div className="space-y-6">
        <PageHeader title={PAGE_TITLE} description={PAGE_DESCRIPTION} />
        <EmptyState
          icon={TrendingUp}
          title="Select a business to view analytics"
          description="Choose an active business from the selector above to load its lead and participation analytics. Analytics are kept separate for each business."
        />
      </div>
    );
  }

  // Standalone-event figures are extra: if they fail, the exhibition figures still show (as on the Leads page).
  if (analytics.isError || participations.isError) {
    return (
      <ErrorState
        description="Could not load your analytics. Please try again."
        onRetry={() => {
          void analytics.refetch();
          void eventAnalytics.refetch();
          void participations.refetch();
          void eventParticipations.refetch();
        }}
      />
    );
  }

  // Leads from exhibitions and from standalone events, as the Leads page counts them.
  const data = combineLeadAnalytics(analytics.data, eventAnalytics.data)!;
  const businessId = getActiveExhibitorBusinessId();
  const confirmed: ConfirmedRow[] = [
    ...(participations.data ?? [])
      .filter((p) => p.status === "confirmed")
      .map((p) => ({
        key: `exhibition:${p.id}`,
        name: p.exhibition?.name ?? "Exhibition",
        kind: "Exhibition" as const,
        city: p.exhibition?.city ?? null,
        startDate: p.exhibition?.startDate ?? null,
        // The stall booked on the map; the organizer's booth number only for older bookings without one.
        stall: (p.stalls ?? []).map((stall) => stall.code).filter(Boolean).join(", ") || p.boothNumber || "—",
      })),
    ...(eventParticipations.data ?? [])
      .filter((p) => p.status === "CONFIRMED" && (!businessId || p.exhibitorBusinessId === businessId))
      .map((p) => ({
        key: `event:${p.id}`,
        name: p.event?.title ?? "Event",
        kind: "Event" as const,
        city: p.event?.city ?? null,
        startDate: p.event?.startDate ?? null,
        stall: "—",
      })),
  ].sort((a, b) => (b.startDate ?? "").localeCompare(a.startDate ?? ""));

  if (data.totalLeads === 0 && confirmed.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title={PAGE_TITLE} description={PAGE_DESCRIPTION} />
        <EmptyState
          icon={TrendingUp}
          title="No analytics yet"
          description="Once you have a confirmed booking and start capturing leads, your performance appears here."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title={PAGE_TITLE} description={PAGE_DESCRIPTION} />

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard title="Total leads" value={data.totalLeads.toLocaleString("en-IN")} icon={Target} />
        <StatCard title="Converted" value={data.convertedLeads.toLocaleString("en-IN")} icon={TrendingUp} />
        <StatCard title="Conversion rate" value={`${Math.round(data.conversionRate * 100)}%`} icon={Users} />
        <StatCard title="Follow-ups due" value={data.followUpsDue.toLocaleString("en-IN")} icon={Clock} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <StatCard title="Visitors met" value={data.visitorsInteractedWith.toLocaleString("en-IN")} icon={Users} />
        <StatCard title="New leads" value={data.newLeads.toLocaleString("en-IN")} icon={Target} />
      </div>

      <div className="bg-card border border-border rounded-xl p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold flex items-center gap-2">
            <Calendar className="w-5 h-5 text-primary" aria-hidden />
            Confirmed exhibitions and events
          </h3>
          <Link to="/exhibitor-dashboard/participations" className="text-sm text-primary hover:underline">My bookings</Link>
        </div>
        <div className="overflow-x-auto">
          <StackTable className="w-full">
            <thead className="bg-secondary/50">
              <tr>
                <th className="text-left p-4 text-sm font-medium">Name</th>
                <th className="text-left p-4 text-sm font-medium">Starts</th>
                <th className="text-left p-4 text-sm font-medium">City</th>
                <th className="text-left p-4 text-sm font-medium">Stall</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {confirmed.map((row) => (
                <tr key={row.key} className="hover:bg-secondary/30">
                  <td className="p-4">
                    <p className="font-medium">{row.name}</p>
                    <p className="text-xs text-muted-foreground">{row.kind}</p>
                  </td>
                  <td className="p-4 text-muted-foreground whitespace-nowrap">{dates(row.startDate)}</td>
                  <td className="p-4 text-muted-foreground">{row.city ?? "—"}</td>
                  <td className="p-4 font-mono text-sm">{row.stall}</td>
                </tr>
              ))}
              {confirmed.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-muted-foreground">
                    No confirmed exhibitions or events yet.
                  </td>
                </tr>
              )}
            </tbody>
          </StackTable>
        </div>
      </div>
    </div>
  );
}
