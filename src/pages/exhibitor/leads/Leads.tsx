import { PhoneFilters } from "@/components/ui/phone-filters";
import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useExpoPassPlaces } from "@/hooks/exhibitor/useExhibitorExpoPass";
import { Search, Filter, Download, Plus, Target, Mail, Phone, Users, Clock, TrendingUp, QrCode, Stamp } from "lucide-react";
import { StatCard } from "@/components/ui/stat-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { hasExhibitorPermissionForBusiness } from "@/lib/permissions";
import { getActiveExhibitorBusinessId } from "@/lib/apiClient";
import { useBusiness } from "@/hooks/exhibitor/useBusiness";
import { useEventLeads, useEventLeadAnalytics, useEventLeadFollowUps, useUpdateEventLeadFollowUp, useCreateEventLead, exportEventLeads } from "@/hooks/exhibitor/useEventLeads";
import { useLeadCaptureContexts } from "@/hooks/exhibitor/useEventLeadCapture";
import { formatShortDate, formatDateTime } from "@/lib/dateFormat";

const statusOptions = ["new", "contacted", "interested", "qualified", "negotiation", "converted", "lost"];
const priorityOptions = ["low", "medium", "high"];

function AddLeadDialog({ onClose, businessId }: { onClose: () => void; businessId: string | undefined }) {
  // Only the selected business's exhibitions and events: a lead belongs to the business that met the visitor.
  const { data: contexts = [], isLoading: contextsLoading } = useLeadCaptureContexts();
  const options = contexts.filter((context) => !businessId || context.exhibitorBusinessId === businessId);
  const createLead = useCreateEventLead();

  const [contextId, setContextId] = useState("");
  const [visitorName, setVisitorName] = useState("");
  const [visitorEmail, setVisitorEmail] = useState("");
  const [visitorPhone, setVisitorPhone] = useState("");
  const [notes, setNotes] = useState("");

  const handleSubmit = () => {
    const context = options.find((option) => option.contextId === contextId);
    if (!context) {
      toast.error("Select where you met this visitor");
      return;
    }
    if (!visitorName.trim()) {
      toast.error("Enter the visitor's name");
      return;
    }
    createLead.mutate(
      {
        eventId: context.eventId,
        exhibitorBusinessId: context.exhibitorBusinessId,
        exhibitionExhibitorId: context.exhibitionExhibitorId ?? undefined,
        eventExhibitorParticipationId: context.eventExhibitorParticipationId ?? undefined,
        visitorName: visitorName.trim(),
        visitorEmail: visitorEmail.trim() || undefined,
        visitorPhone: visitorPhone.trim() || undefined,
        notes: notes.trim() || undefined,
      },
      {
        onSuccess: () => {
          toast.success("Visitor added");
          onClose();
        },
        onError: (err) => toast.error(err instanceof Error ? err.message : "Could not add this visitor"),
      }
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a visitor you met</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 pt-2">
          <div className="space-y-2">
            <Label>Exhibition or event</Label>
            <Select value={contextId} onValueChange={setContextId}>
              <SelectTrigger aria-label="Select exhibition or event">
                <SelectValue placeholder="Select exhibition or event" />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.contextId} value={option.contextId}>
                    {option.exhibitionName ?? option.eventTitle}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!contextsLoading && options.length === 0 && (
              <p className="text-xs text-muted-foreground">
                You can add visitors once your place at an exhibition or event is confirmed.
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Name</Label>
              <Input value={visitorName} onChange={(e) => setVisitorName(e.target.value)} placeholder="Visitor name" />
            </div>
            <div className="space-y-2">
              <Label>Phone</Label>
              <Input value={visitorPhone} onChange={(e) => setVisitorPhone(e.target.value)} placeholder="Phone" />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Email</Label>
            <Input type="email" value={visitorEmail} onChange={(e) => setVisitorEmail(e.target.value)} placeholder="Email" />
          </div>
          <div className="space-y-2">
            <Label>Notes</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="What did they ask about?" />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={createLead.isPending || options.length === 0}>
              {createLead.isPending ? "Adding..." : "Add visitor"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function Leads() {
  const { user } = useAuth();
  // Everything here is for the business picked in the selector, like the lead totals above the list.
  const businessQuery = useBusiness();
  const businessId = businessQuery.data?.id ?? getActiveExhibitorBusinessId() ?? undefined;
  const { data: places } = useExpoPassPlaces();
  const canCapture = hasExhibitorPermissionForBusiness(user?.roles, businessId, "lead:capture");
  // Adding a visitor by hand is a change to the lead list, so it needs the same right as editing a lead.
  const canAdd = hasExhibitorPermissionForBusiness(user?.roles, businessId, "lead:manage");
  const canExport = hasExhibitorPermissionForBusiness(user?.roles, businessId, "lead:export");
  const canViewLeads = hasExhibitorPermissionForBusiness(user?.roles, businessId, "lead:view");

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string>("all");
  const [priority, setPriority] = useState<string>("all");
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [showAdd, setShowAdd] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [followUpDue, setFollowUpDue] = useState<"OVERDUE" | "TODAY" | "UPCOMING" | "ALL">("ALL");
  const [followUpsAssignedToMe, setFollowUpsAssignedToMe] = useState(false);
  const [followUpSearch, setFollowUpSearch] = useState("");
  const [followUpPage, setFollowUpPage] = useState(1);

  const listFilters = {
    search: search || undefined,
    status: status === "all" ? undefined : status.toUpperCase(),
    priority: priority === "all" ? undefined : priority.toUpperCase(),
  };
  const { data, isLoading, isError, refetch } = useEventLeads(listFilters, page, pageSize);
  const leads = data?.leads ?? [];
  const pagination = data?.pagination;
  const { data: analytics } = useEventLeadAnalytics();
  const { data: followUpData, isLoading: followUpsLoading, isError: followUpsError, refetch: refetchFollowUps } = useEventLeadFollowUps(
    { due: followUpDue, assignedToMe: followUpsAssignedToMe, search: followUpSearch || undefined },
    followUpPage,
    pageSize,
    canViewLeads,
  );
  const updateFollowUp = useUpdateEventLeadFollowUp();
  const followUps = followUpData?.followUps ?? [];
  const followUpPagination = followUpData?.pagination;

  const handleExport = async () => {
    setIsExporting(true);
    try {
      await exportEventLeads(listFilters);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Export failed");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Leads" description="Visitors you met at your exhibitions and events"
        actions={
          <>
          {canCapture && (places?.length ?? 0) > 0 && (
            <Button variant="outline" asChild>
              <Link to="/exhibitor-dashboard/leads/expo-pass"><Stamp className="mr-2 h-4 w-4" aria-hidden="true" />Expo Pass</Link>
            </Button>
          )}
          {canCapture && (
            <Button variant="outline" asChild>
              <Link to="/exhibitor-dashboard/leads/capture">
                <QrCode className="w-4 h-4 mr-2" />
                Capture visitor
              </Link>
            </Button>
          )}
          {canExport && (
            <Button variant="outline" onClick={handleExport} disabled={isExporting || leads.length === 0}>
              <Download className="w-4 h-4 mr-2" />
              {isExporting ? "Exporting..." : "Export"}
            </Button>
          )}
          {canAdd && (
            <Button onClick={() => setShowAdd(true)}>
              <Plus className="w-4 h-4 mr-2" />
              Add visitor
            </Button>
          )}
          </>
        }
      />

      {analytics && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatCard title="Total leads" value={analytics.totalLeads} icon={Target} />
          <StatCard title="Conversion rate" value={`${Math.round(analytics.conversionRate * 100)}%`} icon={TrendingUp} />
          <StatCard title="Follow-ups due" value={analytics.followUpsDue} icon={Clock} />
          <StatCard title="Visitors met" value={analytics.visitorsInteractedWith} icon={Users} />
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            aria-label="Search leads by name, email, or phone"
            placeholder="Search by name, email, or phone..."
            className="pl-9"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
        </div>
        <PhoneFilters active={status !== "all" || priority !== "all"}>
        <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}>
          <SelectTrigger className="w-full sm:w-44" aria-label="Status">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All status</SelectItem>
            {statusOptions.map((s) => (
              <SelectItem key={s} value={s} className="capitalize">
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={priority} onValueChange={(value) => { setPriority(value); setPage(1); }}>
          <SelectTrigger className="w-full sm:w-36" aria-label="Priority">
            <SelectValue placeholder="Priority" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All priority</SelectItem>
            {priorityOptions.map((p) => (
              <SelectItem key={p} value={p} className="capitalize">
                {p}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        </PhoneFilters>
      </div>

      {isLoading ? (
        <LoadingState label="Loading leads..." />
      ) : isError ? (
        <ErrorState description="Couldn't load leads." onRetry={() => refetch()} />
      ) : leads.length === 0 ? (
        <EmptyState
          icon={Target}
          title={search || status !== "all" || priority !== "all" ? "No leads match these filters" : "No leads yet"}
          description="Visitors you scan or add at your stall will show up here."
          action={
            canAdd ? (
              <Button onClick={() => setShowAdd(true)}>
                <Plus className="w-4 h-4 mr-2" />
                Add visitor
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden overflow-x-auto">
          <StackTable className="w-full">
            <thead className="bg-secondary/50">
              <tr>
                <th className="text-left p-4 text-sm font-medium">Visitor</th>
                <th className="text-left p-4 text-sm font-medium">Exhibition or event</th>
                <th className="text-left p-4 text-sm font-medium">Status</th>
                <th className="text-left p-4 text-sm font-medium">Priority</th>
                <th className="text-left p-4 text-sm font-medium">Assigned to</th>
                <th className="text-left p-4 text-sm font-medium">Next follow-up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {leads.map((lead) => {
                const nextFollowUp = lead.followUps.find((item) => item.status === "OPEN");
                return (
                  <tr key={lead.id} className="hover:bg-secondary/30">
                    <td className="p-4">
                      <Link to={`/exhibitor-dashboard/leads/event-${lead.id}`} className="font-medium hover:text-primary">
                        {lead.visitorName || "Unknown visitor"}
                      </Link>
                      <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
                        {lead.visitorEmail && (
                          <span className="flex items-center gap-1">
                            <Mail className="w-3 h-3" />
                            {lead.visitorEmail}
                          </span>
                        )}
                        {lead.visitorPhone && (
                          <span className="flex items-center gap-1">
                            <Phone className="w-3 h-3" />
                            {lead.visitorPhone}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-4 text-sm text-muted-foreground">{lead.event.title}{lead.stall ? ` · Stall ${lead.stall.code}` : ""}</td>
                    <td className="p-4"><StatusBadge status={lead.status.toLowerCase()} /></td>
                    <td className="p-4 text-sm capitalize">{lead.priority.toLowerCase()}</td>
                    <td className="p-4 text-sm text-muted-foreground">{lead.assignedToUser?.fullName ?? lead.assignedToUser?.email ?? "Unassigned"}</td>
                    <td className="p-4 text-sm text-muted-foreground">{nextFollowUp ? formatShortDate(nextFollowUp.dueAt) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </StackTable>
        </div>
      )}

      {pagination && pagination.total > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-muted-foreground">
          <p>
            Showing {(pagination.page - 1) * pagination.pageSize + 1}–
            {Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total} leads
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1}>
              Previous
            </Button>
            <span aria-live="polite">Page {pagination.page} of {Math.max(1, pagination.totalPages)}</span>
            <Button variant="outline" size="sm" onClick={() => setPage((current) => Math.min(pagination.totalPages, current + 1))} disabled={page >= pagination.totalPages}>
              Next
            </Button>
          </div>
        </div>
      )}

      {canViewLeads && (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold">Follow-up work queue</h2>
              <p className="text-sm text-muted-foreground">Visitors to get back to: overdue, due today and coming up.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Select value={followUpDue} onValueChange={(value) => { setFollowUpDue(value as typeof followUpDue); setFollowUpPage(1); }}>
                <SelectTrigger className="w-full sm:w-40" aria-label="Due date"><SelectValue placeholder="Due date" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All open tasks</SelectItem>
                  <SelectItem value="OVERDUE">Overdue</SelectItem>
                  <SelectItem value="TODAY">Due today</SelectItem>
                  <SelectItem value="UPCOMING">Upcoming</SelectItem>
                </SelectContent>
              </Select>
              <Select value={followUpsAssignedToMe ? "mine" : "all"} onValueChange={(value) => { setFollowUpsAssignedToMe(value === "mine"); setFollowUpPage(1); }}>
                <SelectTrigger className="w-full sm:w-40" aria-label="Assignee"><SelectValue placeholder="Assignee" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All team tasks</SelectItem>
                  <SelectItem value="mine">Assigned to me</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <Input
            aria-label="Search follow-up tasks by visitor"
            placeholder="Search follow-ups by visitor name, email, or phone..."
            value={followUpSearch}
            onChange={(e) => { setFollowUpSearch(e.target.value); setFollowUpPage(1); }}
          />
          {followUpsLoading ? <LoadingState label="Loading follow-up tasks..." /> : followUpsError ? (
            <ErrorState description="Couldn't load follow-up tasks." onRetry={() => refetchFollowUps()} />
          ) : followUps.length === 0 ? (
            <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
              No open follow-ups match these filters.
            </div>
          ) : (
            <div className="space-y-2">
              {followUps.map((item) => {
                const canManageFollowUp = Boolean(item.lead.exhibitorBusiness?.id) &&
                  hasExhibitorPermissionForBusiness(user?.roles, item.lead.exhibitorBusiness!.id, "lead:manage");
                const startOfToday = new Date();
                startOfToday.setHours(0, 0, 0, 0);
                const overdue = new Date(item.dueAt).getTime() < startOfToday.getTime();
                return (
                  <div key={item.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link to={"/exhibitor-dashboard/leads/event-" + item.lead.id} className="font-medium hover:text-primary">{item.lead.visitorName || "Unknown visitor"}</Link>
                        <StatusBadge status={overdue ? "overdue" : "open"} />
                        <span className="text-xs text-muted-foreground">{item.lead.priority.toLowerCase()} priority</span>
                      </div>
                      <p className="text-sm text-muted-foreground">{item.lead.event.title}{item.lead.stall ? " · Stall " + item.lead.stall.code : ""}</p>
                      <p className="text-xs text-muted-foreground">Due {formatDateTime(item.dueAt)} · {item.assignedToUser.fullName ?? item.assignedToUser.email}</p>
                      {item.note && <p className="text-sm">{item.note}</p>}
                    </div>
                    {canManageFollowUp && <Button
                      size="sm"
                      variant="outline"
                      disabled={updateFollowUp.isPending}
                      onClick={() => updateFollowUp.mutate(
                        { id: item.lead.id, followUpId: item.id, status: "COMPLETED" },
                        { onSuccess: () => toast.success("Follow-up completed"), onError: (error) => toast.error(error instanceof Error ? error.message : "Could not complete follow-up") },
                      )}
                    >Mark complete</Button>}
                  </div>
                );
              })}
            </div>
          )}
          {followUpPagination && followUpPagination.total > 0 && (
            <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <p>Showing {(followUpPagination.page - 1) * followUpPagination.pageSize + 1}–{Math.min(followUpPagination.page * followUpPagination.pageSize, followUpPagination.total)} of {followUpPagination.total} tasks</p>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setFollowUpPage((current) => Math.max(1, current - 1))} disabled={followUpPage <= 1}>Previous</Button>
                <span>Page {followUpPagination.page} of {Math.max(1, followUpPagination.totalPages)}</span>
                <Button variant="outline" size="sm" onClick={() => setFollowUpPage((current) => Math.min(followUpPagination.totalPages, current + 1))} disabled={followUpPage >= followUpPagination.totalPages}>Next</Button>
              </div>
            </div>
          )}
        </section>
      )}

      {showAdd && <AddLeadDialog onClose={() => setShowAdd(false)} businessId={businessId} />}
    </div>
  );
}
