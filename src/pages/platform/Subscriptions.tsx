import { PhoneFilters } from "@/components/ui/phone-filters";
import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Search, Repeat, Download } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { Progress } from "@/components/ui/progress";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatCurrency } from "@/lib/utils";
import { auditActionLabel } from "@/lib/auditActionLabel";
import { toCsv, downloadCsv } from "@/lib/csv";
import { toast } from "sonner";
import {
  usePlatformSubscriptions,
  fetchAllPlatformSubscriptions,
  usePlatformOrganizerSubscription,
  usePlatformOrganizerAudit,
  usePlatformPlans,
} from "@/hooks/platform/usePlatformAdmin";
import { SubscriptionPanel } from "@/components/platform/SubscriptionPanel";
import { formatDateTime } from "@/lib/dateFormat";

const STATUS_OPTIONS = [["active", "Active"], ["trialing", "On trial"], ["expired", "Expired"], ["cancelled", "Cancelled"], ["inactive", "Inactive"]] as const;

/** The entitlement resource with the highest utilization against a real limit — the most useful single number to show in a table cell. Returns null when every resource is unlimited. */
function primaryUsage(usage: { resource: string; currentUsage: number; limit: number | null }[] | null) {
  if (!usage) return null;
  const withLimit = usage.filter((u) => u.limit !== null && u.limit > 0);
  if (withLimit.length === 0) return null;
  return withLimit.reduce((worst, u) => (u.currentUsage / (u.limit as number) > worst.currentUsage / (worst.limit as number) ? u : worst));
}

const RESOURCE_LABEL: Record<string, string> = {
  exhibition: "exhibitions",
  exhibitor: "exhibitors",
  visitor: "visitors",
  stall: "stalls",
  team_member: "team members",
};

function billingCycleLabel(interval: string) {
  return { monthly: "Monthly", yearly: "Yearly", one_time: "One-time", custom: "Per event" }[interval] ?? interval;
}

function SubscriptionDetailDrawer({ organizerId, organizerName, onClose }: { organizerId: string; organizerName: string; onClose: () => void }) {
  const { data, isLoading } = usePlatformOrganizerSubscription(organizerId);
  const { data: auditLogs = [] } = usePlatformOrganizerAudit(organizerId);

  const subscriptionEvents = auditLogs.filter((log) => log.action.startsWith("subscription.") || log.action.startsWith("entitlement."));

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{organizerName}</SheetTitle>
        </SheetHeader>
        <div className="mt-4 space-y-6">
          <div className="flex items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to={`/platform/organizers/${organizerId}`}>View organizer</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/platform/payments">View payment history</Link>
            </Button>
          </div>

          {isLoading ? <LoadingState label="Loading subscription..." /> : <SubscriptionPanel organizerId={organizerId} data={data} />}

          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="p-4 border-b border-border">
              <h3 className="font-semibold text-sm">Subscription history</h3>
            </div>
            {subscriptionEvents.length === 0 ? (
              <EmptyState title="No subscription events recorded yet" />
            ) : (
              <div className="divide-y divide-border">
                {subscriptionEvents.map((log) => (
                  <div key={log.id} className="p-3 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium">{auditActionLabel(log.action)}</p>
                      {log.actorUser && <p className="text-xs text-muted-foreground">by {log.actorUser.fullName ?? log.actorUser.email}</p>}
                    </div>
                    <span className="text-xs text-muted-foreground">{formatDateTime(log.createdAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

type QuickFilter = "all" | "trialing" | "active" | "expiringSoon" | "expired" | "cancelled" | "inactive";

export default function PlatformSubscriptions() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [exporting, setExporting] = useState(false);
  const [filter, setFilter] = useState<QuickFilter>("all");
  const [planFilter, setPlanFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(null);

  // Wait for a pause in typing before asking the server, and start from the first page.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const listFilters = {
    search: search || undefined,
    status: filter !== "all" && filter !== "expiringSoon" ? filter : undefined,
    expiringSoon: filter === "expiringSoon",
    planId: planFilter !== "all" ? planFilter : undefined,
  };
  const { data, isLoading, isError, refetch } = usePlatformSubscriptions({ ...listFilters, page, limit: pageSize });
  const { data: plansData = [] } = usePlatformPlans();

  const allRows = data?.subscriptions ?? [];

  const plans = plansData.map((plan) => [plan.id, plan.name] as [string, string]);
  const rows = allRows;
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));

  const hasActiveFilters = !!searchInput || filter !== "all" || planFilter !== "all";
  const clearFilters = () => {
    setSearchInput("");
    setSearch("");
    setFilter("all");
    setPlanFilter("all");
    setPage(1);
  };

  const handleExport = async () => {
    setExporting(true);
    let exportRows: typeof rows;
    try {
      exportRows = await fetchAllPlatformSubscriptions(listFilters);
    } catch {
      toast.error("Couldn't export subscriptions. Please try again.");
      setExporting(false);
      return;
    }
    setExporting(false);
    const csv = toCsv(
      exportRows.map((r) => {
        const sub = r.subscription;
        const usage = primaryUsage(r.usage);
        return {
          organizer: r.organizerName,
          plan: sub?.plan.name ?? "",
          status: sub?.status ?? "no plan",
          billingCycle: sub ? billingCycleLabel(sub.plan.billingInterval) : "",
          startDate: sub?.currentPeriodStart ?? sub?.createdAt ?? "",
          renewalOrExpiry: sub?.currentPeriodEnd ?? sub?.trialEndsAt ?? "",
          usage: usage ? `${usage.currentUsage}/${usage.limit}` : "unlimited",
          amount: sub ? Number(sub.plan.price) : "",
          lastUpdated: sub?.updatedAt ?? "",
        };
      }),
      [
        { key: "organizer", label: "Organizer" },
        { key: "plan", label: "Plan" },
        { key: "status", label: "Status" },
        { key: "billingCycle", label: "Billing cycle" },
        { key: "startDate", label: "Start date" },
        { key: "renewalOrExpiry", label: "Renewal / Expiry" },
        { key: "usage", label: "Usage" },
        { key: "amount", label: "Amount" },
        { key: "lastUpdated", label: "Last updated" },
      ]
    );
    downloadCsv("subscriptions.csv", csv);
  };

  return (
    <div className="space-y-4">

      <PageHeader
        title="Subscribers" description="Which plan every organizer is on."
        actions={
          <>
            <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={handleExport} disabled={rows.length === 0 || exporting}>
            <Download className="w-4 h-4 mr-2" />
            {exporting ? "Exporting..." : "Export CSV"}
          </Button>
        </div>
          </>
        }
      />

      {isLoading ? (
        <LoadingState label="Loading subscribers..." />
      ) : isError || !data ? (
        <ErrorState description="Couldn't load subscribers." onRetry={() => refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard title="Paying" value={data.summary.paying.toLocaleString("en-IN")} />
            <StatCard title="On Free" value={data.summary.free.toLocaleString("en-IN")} />
            <StatCard title="Ending in 7 days" value={data.summary.expiringSoon.toLocaleString("en-IN")} />
            <StatCard title="Monthly income" value={formatCurrency(data.summary.mrr)} />
          </div>

          <div className="flex flex-wrap gap-2 sticky top-0 z-10 bg-background/95 backdrop-blur py-2 -my-2">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input aria-label="Search organizers" placeholder="Search organizers" className="pl-9" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
            </div>
            <PhoneFilters>
              <Select value={filter} onValueChange={(v) => { setFilter(v as QuickFilter); setPage(1); }}>
                <SelectTrigger aria-label="Filter by status" className="w-40">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Any status</SelectItem>
                  <SelectItem value="expiringSoon">Ending in 7 days</SelectItem>
                  {STATUS_OPTIONS.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={planFilter} onValueChange={(value) => { setPlanFilter(value); setPage(1); }}>
                <SelectTrigger aria-label="Filter by plan" className="w-40">
                  <SelectValue placeholder="Plan" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All plans</SelectItem>
                  {plans.map(([id, name]) => (
                    <SelectItem key={id} value={id}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {hasActiveFilters && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              )}
            </PhoneFilters>
          </div>

          {rows.length === 0 ? (
            <EmptyState
              icon={Repeat}
              title={allRows.length === 0 ? "No subscribers yet" : "No organizers match these filters."}
              description={(data?.total ?? 0) === 0 ? "Organizers appear here when they sign up." : undefined}
              action={
                hasActiveFilters ? (
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
              <StackTable className="w-full">
                <thead className="bg-secondary/50">
                  <tr>
                    <th className="text-left p-3 text-xs font-medium text-muted-foreground">Organizer</th>
                    <th className="text-left p-3 text-xs font-medium text-muted-foreground">Plan</th>
                    <th className="text-left p-3 text-xs font-medium text-muted-foreground">Status</th>
                    <th className="text-left p-3 text-xs font-medium text-muted-foreground">Usage</th>
                    <th className="text-left p-3 text-xs font-medium text-muted-foreground">Ends</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((row) => {
                    const sub = row.subscription;
                    const usage = primaryUsage(row.usage);
                    return (
                      <tr key={row.organizerId} className="hover:bg-secondary/30 transition-colors">
                        <td className="p-3">
                          <button type="button" className="text-left text-sm font-medium text-primary hover:underline" onClick={() => setSelected({ id: row.organizerId, name: row.organizerName })}>{row.organizerName}</button>
                        </td>
                        <td className="p-3 text-sm text-muted-foreground">
                          {sub ? (sub.plan.code === "enterprise" ? `${sub.plan.name} (Custom)` : Number(sub.plan.price) > 0 ? `${sub.plan.name} · ${formatCurrency(Number(sub.plan.price))}` : sub.plan.name) : "—"}
                        </td>
                        <td className="p-3">{sub ? <StatusBadge status={sub.status} /> : <span className="text-sm text-muted-foreground">No plan</span>}</td>
                        <td className="p-3 w-40">
                          {usage ? (
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">
                                {usage.currentUsage.toLocaleString("en-IN")} / {usage.limit} {RESOURCE_LABEL[usage.resource] ?? usage.resource}
                              </p>
                              <Progress aria-label={`${RESOURCE_LABEL[usage.resource] ?? usage.resource} used`} value={Math.min(100, (usage.currentUsage / (usage.limit as number)) * 100)} className="h-1.5" />
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">Unlimited</span>
                          )}
                        </td>
                        <td className="p-3 text-sm text-muted-foreground">
                          {sub?.currentPeriodEnd
                            ? new Date(sub.currentPeriodEnd).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
                            : sub?.trialEndsAt
                              ? new Date(sub.trialEndsAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
                              : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </StackTable>
            </div>
          )}
          {(data?.total ?? 0) > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, data?.total ?? 0)} of {data?.total ?? 0} organizers
              </p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</Button>
                <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>Next</Button>
              </div>
            </div>
          )}
        </>
      )}

      {selected && (
        <SubscriptionDetailDrawer organizerId={selected.id} organizerName={selected.name} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
