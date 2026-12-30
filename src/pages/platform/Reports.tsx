import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Download, DollarSign, CreditCard, Calendar, Landmark, Store, Users, Repeat, Activity } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { DateRangeControl, rangeForPreset, type DashboardRange } from "@/components/platform/dashboard/DateRangeControl";
import { RevenueOverview } from "@/components/platform/dashboard/RevenueOverview";
import { PlatformActivity } from "@/components/platform/dashboard/PlatformActivity";
import { ExhibitionPerformance } from "@/components/platform/dashboard/ExhibitionPerformance";
import { TopExhibitionsTable } from "@/components/platform/dashboard/TopExhibitionsTable";
import { TopOrganizersTable } from "@/components/platform/dashboard/TopOrganizersTable";
import { SubscriptionHealth } from "@/components/platform/dashboard/SubscriptionHealth";
import { RecentActivityFeed } from "@/components/platform/dashboard/RecentActivityFeed";
import { PersonalizationPerformance } from "@/components/platform/dashboard/PersonalizationPerformance";
import { formatCurrency } from "@/lib/utils";
import { toCsv, downloadCsv } from "@/lib/csv";
import { api, ApiError } from "@/lib/apiClient";
import { toast } from "sonner";

type ReportExport = "payments" | "organizers" | "exhibitors" | "visitors" | "subscriptions" | "activity";
import {
  usePlatformDashboard,
  usePlatformPaymentsPage,
  usePlatformReportSummary,
  usePlatformExhibitions,
  usePlatformOrganizers,
  usePlatformExhibitorsPage,
  usePlatformVisitorsPage,
  usePlatformSubscriptions,
} from "@/hooks/platform/usePlatformAdmin";

interface PaymentRow {
  id: string;
  amount: string | number;
  currency: string;
  provider: string | null;
  status: string;
  createdAt: string;
  /** What it paid for: tickets (either checkout), a stall, a plan or a banner. Set by the server. */
  kind: "ticket" | "stall" | "plan" | "banner" | null;
  forName: string | null;
}
interface ExhibitionRow {
  id: string;
  name: string;
  city: string | null;
  status: string;
  createdAt: string;
  organizer: { id: string; name: string };
}
interface ExhibitorRow {
  id: string;
  companyName: string | null;
  kycStatus: string;
  createdAt: string;
  owner: { email: string; fullName: string | null };
  participationsCount: number;
}
interface VisitorRow {
  id: string;
  fullName: string | null;
  email: string;
  createdAt: string;
  ticketsCount: number;
}

function inRange(iso: string, range: DashboardRange) {
  const t = new Date(iso).getTime();
  return t >= range.from.getTime() && t <= range.to.getTime();
}

function TrendUnavailableNote() {
  return (
    <p className="text-xs text-muted-foreground italic">Trend unavailable — historical data is not tracked for this metric yet.</p>
  );
}

function ReportCard({ title, description, action }: { title: string; description: string; action?: React.ReactNode }) {
  return (
    <div className="bg-card border border-border rounded-xl p-4 flex items-center justify-between gap-4">
      <div>
        <h3 className="font-semibold text-sm">{title}</h3>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
      </div>
      {action}
    </div>
  );
}

function ExportButton<T extends Record<string, unknown>>({
  rows,
  columns,
  filename,
}: {
  rows: T[];
  columns: { key: keyof T; label: string }[];
  filename: string;
}) {
  return (
    <Button variant="outline" size="sm" disabled={rows.length === 0} onClick={() => downloadCsv(filename, toCsv(rows, columns))}>
      <Download className="w-3.5 h-3.5" />
      Export CSV
    </Button>
  );
}

function RevenueReport({
  range,
  data,
  isLoading,
  isError,
  refetch,
}: {
  range: DashboardRange;
  data: ReturnType<typeof usePlatformDashboard>["data"];
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}) {
  if (isLoading) return <LoadingState label="Loading revenue report..." />;
  if (isError || !data) return <ErrorState description="Couldn't load the revenue report." onRetry={() => refetch()} />;

  const avgTransaction = data.kpis.transactions.current > 0 ? data.kpis.revenue.current / data.kpis.transactions.current : 0;

  return (
    <div className="space-y-4">
      <ReportCard
        title="Revenue Report"
        description="Gross, refunds, net revenue and platform fees across every organizer"
        action={
          <ExportButton
            rows={data.revenueSeries}
            columns={[
              { key: "date", label: "Date" },
              { key: "revenue", label: "Revenue (INR)" },
              { key: "transactions", label: "Transactions" },
            ]}
            filename={`revenue-report-${range.from.toISOString().slice(0, 10)}-to-${range.to.toISOString().slice(0, 10)}.csv`}
          />
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <StatCard title="Gross Revenue" value={formatCurrency(data.kpis.grossRevenue.current)} />
        <StatCard title="Refunds" value={formatCurrency(data.kpis.refunds.current)} />
        <StatCard title="Net revenue" value={formatCurrency(data.kpis.netRevenue.current)} />
        <StatCard title="Platform Fees Earned" value={formatCurrency(data.kpis.platformEarnings.current)} />
        <StatCard title="Successful Payments" value={data.kpis.transactions.current.toLocaleString("en-IN")} />
        <StatCard title="Average Transaction" value={formatCurrency(Math.round(avgTransaction))} />
      </div>
      <p className="text-xs text-muted-foreground">
        Gross is money collected on payments created in this period; net is gross minus refunds issued on those payments. Platform fees are before refunds and exclude gateway fees and taxes.
      </p>
      <RevenueOverview data={data.revenueSeries} />
    </div>
  );
}

const RECENT_ROWS = 25;

/** Downloads a report's CSV built on the server from every row, not just the rows on screen. */
function ServerExportButton({ report, range, disabled }: { report: ReportExport; range: DashboardRange; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const handle = async () => {
    setBusy(true);
    try {
      const qs = new URLSearchParams({ from: range.from.toISOString(), to: range.to.toISOString() }).toString();
      const blob = await api.download(`/api/platform/reports/${report}/export?${qs}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${report}-report-${range.from.toISOString().slice(0, 10)}-to-${range.to.toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Failed to export the report");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant="outline" size="sm" disabled={busy || disabled} onClick={handle}>
      <Download className="w-3.5 h-3.5" />
      {busy ? "Exporting..." : "Export CSV"}
    </Button>
  );
}

/** "Latest 25 of 1,204 · View all" under a report's table. */
function RecentNote({ shown, total, to, label }: { shown: number; total: number; to: string; label: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      {total > shown ? `Showing the latest ${shown} of ${total.toLocaleString("en-IN")}. ` : ""}
      <Link to={to} className="text-primary hover:underline">
        View all {label}
      </Link>
    </p>
  );
}

type SummaryQuery = ReturnType<typeof usePlatformReportSummary>;

function PaymentsReport({ range, summary }: { range: DashboardRange; summary: SummaryQuery }) {
  const recent = usePlatformPaymentsPage<PaymentRow>({ from: range.from.toISOString(), to: range.to.toISOString(), page: 1, pageSize: RECENT_ROWS });
  const counts = summary.data?.payments;

  if (summary.isLoading || recent.isLoading) return <LoadingState label="Loading payments report..." />;
  if (summary.isError || recent.isError || !counts || !recent.data) {
    return <ErrorState description="Couldn't load the payments report." onRetry={() => { summary.refetch(); recent.refetch(); }} />;
  }
  const payments = recent.data.payments;

  return (
    <div className="space-y-4">
      <ReportCard
        title="Payment Report"
        description="Every payment attempt in the selected period, by status"
        action={<ServerExportButton report="payments" range={range} disabled={counts.total === 0} />}
      />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard title="Paid" value={counts.paid} />
        <StatCard title="Pending" value={counts.pending} />
        <StatCard title="Failed" value={counts.failed} />
        <StatCard title="Refunded" value={counts.refunded} />
        <StatCard title="Cancelled" value={counts.cancelled} />
      </div>
      <TrendUnavailableNote />
      {payments.length === 0 ? (
        <EmptyState title="No payments in this period" />
      ) : (
        <>
          <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
            <StackTable className="w-full">
              <thead className="bg-secondary/50">
                <tr>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">For</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Amount</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Provider</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Status</th>
                  <th className="text-left p-3 text-xs font-medium text-muted-foreground">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {payments.map((p) => (
                  <tr key={p.id} className="hover:bg-secondary/30">
                    <td className="p-3 text-sm font-medium">{p.forName ?? "—"}</td>
                    <td className="p-3 text-sm">{formatCurrency(Number(p.amount))}</td>
                    <td className="p-3 text-sm text-muted-foreground capitalize">{p.provider ?? "—"}</td>
                    <td className="p-3">
                      <StatusBadge status={p.status} />
                    </td>
                    <td className="p-3 text-sm text-muted-foreground">{new Date(p.createdAt).toLocaleDateString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </div>
          <RecentNote shown={payments.length} total={recent.data.total} to="/platform/payments" label="payments" />
        </>
      )}
    </div>
  );
}

function ExhibitionsReport({ range }: { range: DashboardRange }) {
  const { data, isLoading, isError, refetch } = usePlatformExhibitions();
  const all = (data ?? []) as ExhibitionRow[];
  const inPeriod = all.filter((e) => inRange(e.createdAt, range));

  if (isLoading) return <LoadingState label="Loading exhibitions report..." />;
  if (isError) return <ErrorState description="Couldn't load the exhibitions report." onRetry={() => refetch()} />;

  const byStatus = all.reduce<Record<string, number>>((acc, e) => {
    acc[e.status] = (acc[e.status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <ReportCard
        title="Exhibition Report"
        description="Every exhibition on the platform, current status and organizer"
        action={
          <ExportButton
            rows={all.map((e) => ({ name: e.name, organizer: e.organizer.name, city: e.city ?? "", status: e.status, createdAt: e.createdAt }))}
            columns={[
              { key: "name", label: "Exhibition" },
              { key: "organizer", label: "Organizer" },
              { key: "city", label: "City" },
              { key: "status", label: "Status" },
              { key: "createdAt", label: "Created" },
            ]}
            filename="exhibitions-report.csv"
          />
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard title="Total" value={all.length} />
        <StatCard title="Live" value={byStatus.live ?? 0} />
        <StatCard title="Draft" value={byStatus.draft ?? 0} />
        <StatCard title="Paused" value={byStatus.paused ?? 0} />
        <StatCard title="Completed" value={byStatus.completed ?? 0} />
      </div>
      <p className="text-xs text-muted-foreground">{inPeriod.length} exhibitions created in the selected period. Status counts reflect the current total, not the date range.</p>
      <TrendUnavailableNote />
      {all.length === 0 ? (
        <EmptyState title="No exhibitions yet" />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          <StackTable className="w-full">
            <thead className="bg-secondary/50">
              <tr>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Exhibition</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Organizer</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">City</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Status</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {all.map((e) => (
                <tr key={e.id} className="hover:bg-secondary/30">
                  <td className="p-3 text-sm font-medium">{e.name}</td>
                  <td className="p-3 text-sm text-muted-foreground">
                    <Link to={`/platform/organizers/${e.organizer.id}`} className="hover:text-primary">
                      {e.organizer.name}
                    </Link>
                  </td>
                  <td className="p-3 text-sm text-muted-foreground">{e.city ?? "—"}</td>
                  <td className="p-3">
                    <StatusBadge status={e.status} />
                  </td>
                  <td className="p-3 text-sm text-muted-foreground">{new Date(e.createdAt).toLocaleDateString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </div>
      )}
    </div>
  );
}

function OrganizersReport({ range, summary }: { range: DashboardRange; summary: SummaryQuery }) {
  const { data, isLoading, isError, refetch } = usePlatformOrganizers({ limit: RECENT_ROWS });
  const organizers = data ?? [];
  const counts = summary.data?.organizers;

  if (isLoading || summary.isLoading) return <LoadingState label="Loading organizers report..." />;
  if (isError || summary.isError || !counts) return <ErrorState description="Couldn't load the organizers report." onRetry={() => { refetch(); summary.refetch(); }} />;

  return (
    <div className="space-y-4">
      <ReportCard
        title="Organizer Report"
        description="Every organizer on the platform"
        action={
          <ServerExportButton report="organizers" range={range} disabled={counts.total === 0} />
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard title="Total Organizers" value={counts.total} />
        <StatCard title="Active" value={counts.active} />
        <StatCard title="Suspended" value={counts.suspended} />
        <StatCard title="New in Period" value={counts.newInPeriod} />
      </div>
      <p className="text-xs text-muted-foreground">"Total Organizers" is the current platform-wide total, not scoped to the date range — only "New in Period" reflects it.</p>
      <TrendUnavailableNote />
      {organizers.length === 0 ? (
        <EmptyState title="No organizers yet" />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          <StackTable className="w-full">
            <thead className="bg-secondary/50">
              <tr>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Organizer</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Events</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Team</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">KYC</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {organizers.map((o) => (
                <tr key={o.id} className="hover:bg-secondary/30">
                  <td className="p-3 text-sm font-medium">
                    <Link to={`/platform/organizers/${o.id}`} className="hover:text-primary">
                      {o.name}
                    </Link>
                  </td>
                  <td className="p-3 text-sm text-muted-foreground">{o._count.exhibitions}</td>
                  <td className="p-3 text-sm text-muted-foreground">{o._count.memberships}</td>
                  <td className="p-3">
                    <StatusBadge status={o.kycStatus} />
                  </td>
                  <td className="p-3">
                    <StatusBadge status={o.suspended ? "suspended" : "active"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </div>
      )}
      {organizers.length > 0 && <RecentNote shown={organizers.length} total={counts.total} to="/platform/organizers" label="organizers" />}
    </div>
  );
}

function ExhibitorsReport({ range, summary }: { range: DashboardRange; summary: SummaryQuery }) {
  const { data, isLoading, isError, refetch } = usePlatformExhibitorsPage({ pageSize: RECENT_ROWS });
  const exhibitors = (data?.exhibitors ?? []) as ExhibitorRow[];
  const counts = summary.data?.exhibitors;

  if (isLoading || summary.isLoading) return <LoadingState label="Loading exhibitors report..." />;
  if (isError || summary.isError || !counts) return <ErrorState description="Couldn't load the exhibitors report." onRetry={() => { refetch(); summary.refetch(); }} />;

  return (
    <div className="space-y-4">
      <ReportCard
        title="Exhibitor Report"
        description="Every exhibitor business registered on the platform"
        action={
          <ServerExportButton report="exhibitors" range={range} disabled={counts.total === 0} />
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard title="Total Exhibitors" value={counts.total} />
        <StatCard title="KYC Verified" value={counts.verified} />
        <StatCard title="KYC Pending" value={counts.pending} />
        <StatCard title="New in Period" value={counts.newInPeriod} />
      </div>
      <TrendUnavailableNote />
      {exhibitors.length === 0 ? (
        <EmptyState title="No exhibitors yet" />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          <StackTable className="w-full">
            <thead className="bg-secondary/50">
              <tr>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Exhibitor</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Owner</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Participations</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">KYC</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Registered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {exhibitors.map((e) => (
                <tr key={e.id} className="hover:bg-secondary/30">
                  <td className="p-3 text-sm font-medium">{e.companyName ?? "Unnamed business"}</td>
                  <td className="p-3 text-sm text-muted-foreground">{e.owner.fullName ?? e.owner.email}</td>
                  <td className="p-3 text-sm text-muted-foreground">{e.participationsCount}</td>
                  <td className="p-3">
                    <StatusBadge status={e.kycStatus} />
                  </td>
                  <td className="p-3 text-sm text-muted-foreground">{new Date(e.createdAt).toLocaleDateString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </div>
      )}
      {exhibitors.length > 0 && <RecentNote shown={exhibitors.length} total={counts.total} to="/platform/exhibitors" label="exhibitors" />}
    </div>
  );
}

function VisitorsReport({ range, summary }: { range: DashboardRange; summary: SummaryQuery }) {
  const { data, isLoading, isError, refetch } = usePlatformVisitorsPage({ pageSize: RECENT_ROWS });
  const visitors = (data?.visitors ?? []) as VisitorRow[];
  const counts = summary.data?.visitors;

  if (isLoading || summary.isLoading) return <LoadingState label="Loading visitors report..." />;
  if (isError || summary.isError || !counts) return <ErrorState description="Couldn't load the visitors report." onRetry={() => { refetch(); summary.refetch(); }} />;

  return (
    <div className="space-y-4">
      <ReportCard
        title="Visitor Report"
        description="Accounts that have purchased at least one ticket"
        action={
          <ServerExportButton report="visitors" range={range} disabled={counts.total === 0} />
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <StatCard title="Total Visitors" value={counts.total} />
        <StatCard title="New in Period" value={counts.newInPeriod} />
        <StatCard title="Total Tickets" value={counts.tickets} />
      </div>
      <TrendUnavailableNote />
      {visitors.length === 0 ? (
        <EmptyState title="No visitors yet" />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          <StackTable className="w-full">
            <thead className="bg-secondary/50">
              <tr>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Name</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Email</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Tickets</th>
                <th className="text-left p-3 text-xs font-medium text-muted-foreground">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visitors.map((v) => (
                <tr key={v.id} className="hover:bg-secondary/30">
                  <td className="p-3 text-sm font-medium">{v.fullName ?? "—"}</td>
                  <td className="p-3 text-sm text-muted-foreground">{v.email}</td>
                  <td className="p-3 text-sm text-muted-foreground">{v.ticketsCount}</td>
                  <td className="p-3 text-sm text-muted-foreground">{new Date(v.createdAt).toLocaleDateString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </StackTable>
        </div>
      )}
      {visitors.length > 0 && <RecentNote shown={visitors.length} total={counts.total} to="/platform/visitors" label="visitors" />}
    </div>
  );
}

function SubscriptionsReport({ range }: { range: DashboardRange }) {
  const { data, isLoading, isError, refetch } = usePlatformSubscriptions();
  const summary = data?.summary;

  if (isLoading) return <LoadingState label="Loading subscriptions report..." />;
  if (isError || !data) return <ErrorState description="Couldn't load the subscriptions report." onRetry={() => refetch()} />;

  return (
    <div className="space-y-4">
      <ReportCard
        title="Subscription Report"
        description="Latest subscription per organizer, plans and monthly income"
        action={
          <ServerExportButton report="subscriptions" range={range} />
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard title="Active" value={summary?.active ?? 0} />
        <StatCard title="Trial" value={summary?.trialing ?? 0} />
        <StatCard title="Expired" value={summary?.expired ?? 0} />
        <StatCard title="Cancelled" value={summary?.cancelled ?? 0} />
        <StatCard title="Monthly income" value={formatCurrency(summary?.mrr ?? 0)} />
      </div>
      <TrendUnavailableNote />
      <Button asChild variant="outline" size="sm">
        <Link to="/platform/subscriptions">View full subscriptions page</Link>
      </Button>
    </div>
  );
}

function PlatformActivityReport({ range, summary }: { range: DashboardRange; summary: SummaryQuery }) {
  const activity = summary.data?.activity;

  if (summary.isLoading) return <LoadingState label="Loading activity report..." />;
  if (summary.isError || !activity) return <ErrorState description="Couldn't load the activity report." onRetry={() => summary.refetch()} />;

  return (
    <div className="space-y-4">
      <ReportCard
        title="Platform Activity Report"
        description="Audit log events recorded in the selected period"
        action={<ServerExportButton report="activity" range={range} disabled={activity.total === 0} />}
      />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatCard title="Total events" value={activity.total} />
        {activity.byArea.map((row) => (
          <StatCard key={row.area} title={row.area} value={row.count} />
        ))}
      </div>
      <Button asChild variant="outline" size="sm">
        <Link to="/platform/audit-logs">View full audit logs page</Link>
      </Button>
    </div>
  );
}

const CATEGORIES = [
  { key: "revenue", label: "Revenue", icon: DollarSign, description: "Gross, refunds, net and platform fees" },
  { key: "payments", label: "Payments", icon: CreditCard, description: "Payment attempts by status" },
  { key: "exhibitions", label: "Exhibitions", icon: Calendar, description: "Every exhibition and its status" },
  { key: "organizers", label: "Organizers", icon: Landmark, description: "Organizer tenants on the platform" },
  { key: "exhibitors", label: "Exhibitors", icon: Store, description: "Registered exhibitor businesses" },
  { key: "visitors", label: "Visitors", icon: Users, description: "Ticket-buying visitor accounts" },
  { key: "subscriptions", label: "Subscriptions", icon: Repeat, description: "Plans and monthly income" },
  { key: "activity", label: "Platform activity", icon: Activity, description: "Audit log events" },
] as const;

export default function PlatformReports() {
  const [range, setRange] = useState<DashboardRange>(() => rangeForPreset("30d"));
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab = CATEGORIES.find((c) => c.key === asked)?.key ?? "revenue";

  const dashboard = usePlatformDashboard({ from: range.from.toISOString(), to: range.to.toISOString(), granularity: range.granularity });
  const summary = usePlatformReportSummary({ from: range.from.toISOString(), to: range.to.toISOString() });

  return (
    <div className="space-y-6">

      <PageHeader
        title="Reports" description="Every number, by subject"
        actions={
          <>
            <DateRangeControl range={range} onChange={setRange} onRefresh={() => { dashboard.refetch(); summary.refetch(); }} isRefreshing={dashboard.isFetching} />
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard title="Net revenue" value={dashboard.data ? formatCurrency(dashboard.data.kpis.netRevenue.current) : "—"} icon={DollarSign} />
        <StatCard title="Total Organizers" value={dashboard.data?.kpis.organizers.total ?? "—"} icon={Landmark} />
        <StatCard title="Active exhibitions" value={dashboard.data?.kpis.activeExhibitions.current ?? "—"} icon={Calendar} />
        <StatCard title="Total Visitors" value={summary.data?.visitors.total ?? "—"} icon={Users} />
      </div>

      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList className="flex-wrap h-auto">
          {CATEGORIES.map((c) => (
            <TabsTrigger key={c.key} value={c.key}>
              {c.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="revenue" className="mt-4">
          <RevenueReport range={range} data={dashboard.data} isLoading={dashboard.isLoading} isError={dashboard.isError} refetch={dashboard.refetch} />
        </TabsContent>
        <TabsContent value="payments" className="mt-4">
          <PaymentsReport range={range} summary={summary} />
        </TabsContent>
        <TabsContent value="exhibitions" className="mt-4 space-y-4">
          <ExhibitionsReport range={range} />
          {dashboard.data && <ExhibitionPerformance breakdown={dashboard.data.exhibitionBreakdown} />}
          {dashboard.data && <TopExhibitionsTable exhibitions={dashboard.data.topExhibitions} />}
        </TabsContent>
        <TabsContent value="organizers" className="mt-4 space-y-4">
          <OrganizersReport range={range} summary={summary} />
          {dashboard.data && <TopOrganizersTable organizers={dashboard.data.topOrganizers} />}
        </TabsContent>
        <TabsContent value="exhibitors" className="mt-4">
          <ExhibitorsReport range={range} summary={summary} />
        </TabsContent>
        <TabsContent value="visitors" className="mt-4 space-y-4">
          <VisitorsReport range={range} summary={summary} />
          <PersonalizationPerformance from={range.from.toISOString()} to={range.to.toISOString()} />
        </TabsContent>
        <TabsContent value="subscriptions" className="mt-4 space-y-4">
          <SubscriptionsReport range={range} />
          {dashboard.data && <SubscriptionHealth summary={dashboard.data.subscriptions} />}
        </TabsContent>
        <TabsContent value="activity" className="mt-4 space-y-4">
          <PlatformActivityReport range={range} summary={summary} />
          {dashboard.data && <PlatformActivity data={dashboard.data.activityBreakdown} />}
          {dashboard.data && <RecentActivityFeed entries={dashboard.data.recentActivity.slice(0, 10)} />}
        </TabsContent>
      </Tabs>
    </div>
  );
}
