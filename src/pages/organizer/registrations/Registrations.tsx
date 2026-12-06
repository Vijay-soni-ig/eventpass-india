import { StackTable } from "@/components/ui/stack-table";
import { PageHeader } from "@/components/ui/page-header";
import { useEffect, useMemo, useState } from "react";
import { BarChart3, CheckCircle2, Mail, ChevronLeft, ChevronRight, Download, NotebookPen, Settings2, UserPlus, UserRoundCheck, XCircle } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError } from "@/lib/apiClient";
import { useEvents } from "@/hooks/useEvents";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "sonner";
import { formatDateTime } from "@/lib/dateFormat";

type Registration = {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  companyName: string | null;
  status: "PENDING" | "CONFIRMED" | "CANCELLED" | "WAITLISTED";
  registeredAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  organizerNote?: { note: string } | null;
};

type Settings = {
  eventId: string;
  enabled: boolean;
  capacity: number | null;
  requiresApproval: boolean;
  waitlistEnabled?: boolean;
};

type ReportSchedule = { frequency: "DAILY" | "WEEKLY"; enabled: boolean; nextRunAt: string; lastSentAt: string | null; lastError: string | null };

type Analytics = {
  totals: { total: number; pending: number; confirmed: number; cancelled: number; waitlisted?: number };
  capacity: { configured: number | null; utilization: number | null };
  approvalRate: number;
  funnel?: { registered: number; confirmed: number; ticketed: number; checkedIn: number };
  bySource?: Array<{ source: "PUBLIC" | "ORGANIZER" | "ADMIN"; count: number }>;
  trend: Array<{ date: string; registrations: number }>;
};

const statusBadge = (status: Registration["status"]) =>
  status === "CONFIRMED" ? "verified" : status === "PENDING" ? "pending" : status === "WAITLISTED" ? "reserved" : "suspended";

const toDraft = (settings: Settings) => ({
  enabled: settings.enabled,
  capacity: settings.capacity === null ? "" : String(settings.capacity),
  requiresApproval: settings.requiresApproval,
  waitlistEnabled: settings.waitlistEnabled === true,
});

export default function OrganizerRegistrations() {
  const [params, setParams] = useSearchParams();
  const { data: eventsData, isLoading: eventsLoading } = useEvents({ page: 1, limit: 100 });
  const events = (eventsData?.events ?? []).filter((event) => event.moduleEnablements?.some((module) => module.moduleType === "REGISTRATION" && module.enabled));
  const requestedEventId = params.get("eventId");
  const eventId = requestedEventId && events.some((event) => event.id === requestedEventId) ? requestedEventId : events[0]?.id || "";
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ registrations: Registration[]; total: number; pageSize: number } | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsDraft, setSettingsDraft] = useState<{ enabled: boolean; capacity: string; requiresApproval: boolean; waitlistEnabled: boolean } | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [report, setReport] = useState<ReportSchedule | null>(null);
  const [reportFrequency, setReportFrequency] = useState<"DAILY" | "WEEKLY">("DAILY");
  const [reportBusy, setReportBusy] = useState(false);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const confirm = useConfirm();
  const [noteTarget, setNoteTarget] = useState<Registration | null>(null);
  const [noteText, setNoteText] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addForm, setAddForm] = useState({ fullName: "", email: "", phone: "", companyName: "" });

  useEffect(() => { setSelected(new Set()); }, [eventId, page, search, status, retryKey]);

  const selectedEvent = useMemo(() => events.find((event) => event.id === eventId), [events, eventId]);

  useEffect(() => {
    if (events.length && !params.get("eventId")) {
      setParams((current) => { current.set("eventId", events[0].id); return current; }, { replace: true });
    }
  }, [events, params, setParams]);

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    const query = new URLSearchParams({ eventId, page: String(page), limit: "20" });
    if (status !== "ALL") query.set("status", status);
    if (search.trim()) query.set("search", search.trim());
    api.get<{ registrations: Registration[]; total: number; page: number; pageSize: number }>(`/api/organizer/registrations?${query}`)
      .then((result) => { if (!cancelled) setData(result); })
      .catch((requestError: unknown) => { if (!cancelled) setError(requestError instanceof ApiError ? requestError.message : "The registrations service could not be reached. Please try again."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [eventId, page, search, status, retryKey]);

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    setSettingsLoading(true);
    api.get<{ settings: Settings }>(`/api/organizer/registrations/settings/${eventId}`)
      .then((result) => { if (!cancelled) { setSettings(result.settings); setSettingsDraft(toDraft(result.settings)); } })
      .catch(() => { if (!cancelled) setSettings(null); })
      .finally(() => { if (!cancelled) setSettingsLoading(false); });
    return () => { cancelled = true; };
  }, [eventId]);

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    setReport(null);
    api.get<{ schedule: ReportSchedule | null }>(`/api/organizer/registrations/report-schedule/${eventId}`)
      .then((result) => { if (!cancelled) { setReport(result.schedule); if (result.schedule) setReportFrequency(result.schedule.frequency); } })
      .catch(() => { if (!cancelled) setReport(null); });
    return () => { cancelled = true; };
  }, [eventId]);

  const saveReport = async (enabled: boolean) => {
    setReportBusy(true);
    try {
      const result = await api.put<{ schedule: ReportSchedule }>(`/api/organizer/registrations/report-schedule/${eventId}`, { frequency: reportFrequency, enabled });
      setReport(result.schedule);
      toast.success(enabled ? "Report scheduled" : "Report paused");
    } catch (requestError) {
      toast.error(requestError instanceof ApiError ? requestError.message : "The report schedule could not be saved");
    } finally {
      setReportBusy(false);
    }
  };

  const removeReport = async () => {
    setReportBusy(true);
    try {
      await api.delete(`/api/organizer/registrations/report-schedule/${eventId}`);
      setReport(null);
      toast.success("Report removed");
    } catch (requestError) {
      toast.error(requestError instanceof ApiError ? requestError.message : "The report could not be removed");
    } finally {
      setReportBusy(false);
    }
  };

  const sendReportNow = async () => {
    setReportBusy(true);
    try {
      await api.post(`/api/organizer/registrations/report-schedule/${eventId}/send-now`, {});
      toast.success("Report emailed to you");
      const refreshed = await api.get<{ schedule: ReportSchedule | null }>(`/api/organizer/registrations/report-schedule/${eventId}`);
      setReport(refreshed.schedule);
    } catch (requestError) {
      toast.error(requestError instanceof ApiError ? requestError.message : "The report could not be sent");
    } finally {
      setReportBusy(false);
    }
  };

  const saveSettings = async () => {
    if (!settingsDraft) return;
    const capacity = settingsDraft.capacity.trim() === "" ? null : Number(settingsDraft.capacity);
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) { toast.error("Capacity must be a whole number of at least 1, or empty for unlimited"); return; }
    setSettingsSaving(true);
    try {
      const result = await api.put<{ settings: Settings; promotedFromWaitlist?: number }>(`/api/organizer/registrations/settings/${eventId}`, {
        enabled: settingsDraft.enabled, capacity, requiresApproval: settingsDraft.requiresApproval, waitlistEnabled: settingsDraft.waitlistEnabled,
      });
      setSettings(result.settings);
      setSettingsDraft(toDraft(result.settings));
      toast.success(result.promotedFromWaitlist ? `Settings saved. ${result.promotedFromWaitlist} waitlisted ${result.promotedFromWaitlist === 1 ? "person was" : "people were"} moved up.` : "Registration settings saved");
      setRetryKey((key) => key + 1);
    } catch (requestError) {
      toast.error(requestError instanceof ApiError ? requestError.message : "Settings could not be saved");
    } finally {
      setSettingsSaving(false);
    }
  };

  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    setAnalyticsLoading(true);
    api.get<Analytics>(`/api/organizer/registrations/analytics/${eventId}`)
      .then((result) => { if (!cancelled) setAnalytics(result); })
      .catch(() => { if (!cancelled) setAnalytics(null); })
      .finally(() => { if (!cancelled) setAnalyticsLoading(false); });
    return () => { cancelled = true; };
  }, [eventId, retryKey]);

  const updateStatus = async (id: string, next: "CONFIRMED" | "CANCELLED") => {
    try {
      await api.patch<{ registration: Registration }>(`/api/organizer/registrations/${id}/status`, {
        status: next,
        ...(next === "CANCELLED" ? { cancellationReason: "Cancelled by organizer" } : {}),
      });
      toast.success(next === "CONFIRMED" ? "Registration confirmed" : "Registration cancelled");
      setData((current) => current ? {
        ...current,
        registrations: current.registrations.map((item) => item.id === id ? { ...item, status: next, confirmedAt: next === "CONFIRMED" ? new Date().toISOString() : item.confirmedAt, cancelledAt: next === "CANCELLED" ? new Date().toISOString() : null } : item),
      } : current);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "Unable to update registration");
    }
  };

  const selectableIds = (data?.registrations ?? []).filter((item) => item.status !== "CANCELLED").map((item) => item.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selected.has(id));
  const selectedRows = (data?.registrations ?? []).filter((item) => selected.has(item.id));
  const pendingSelected = selectedRows.filter((item) => item.status === "PENDING").length;

  const toggleSelected = (id: string, checked: boolean) => setSelected((current) => {
    const next = new Set(current);
    if (checked) next.add(id); else next.delete(id);
    return next;
  });

  const bulkUpdate = async (next: "CONFIRMED" | "CANCELLED") => {
    const ids = selectedRows.filter((item) => next === "CONFIRMED" ? item.status === "PENDING" : item.status !== "CANCELLED").map((item) => item.id);
    if (!ids.length) return;
    if (next === "CANCELLED") {
      const ok = await confirm({
        title: `Cancel ${ids.length} registration${ids.length === 1 ? "" : "s"}?`,
        description: "These visitors will be notified and their spots released. Cancelled registrations cannot be reopened.",
        confirmLabel: `Cancel ${ids.length} registration${ids.length === 1 ? "" : "s"}`,
        cancelLabel: "Keep them",
        destructive: true,
      });
      if (!ok) return;
    }
    setBulkBusy(true);
    try {
      const result = await api.post<{ results: Array<{ id: string; outcome: string; message?: string }>; summary: { updated: number; skipped: number; failed: number } }>(
        "/api/organizer/registrations/bulk-status",
        { eventId, ids, status: next, ...(next === "CANCELLED" ? { cancellationReason: "Cancelled by organizer" } : {}) },
      );
      const { updated, skipped, failed } = result.summary;
      const verb = next === "CONFIRMED" ? "approved" : "cancelled";
      const parts = [`${updated} ${verb}`];
      if (skipped) parts.push(`${skipped} skipped`);
      if (failed) {
        const reasons = [...new Set(result.results.filter((item) => item.outcome === "failed").map((item) => item.message).filter(Boolean))];
        parts.push(`${failed} failed${reasons.length ? ` (${reasons.join("; ")})` : ""}`);
      }
      if (failed) toast.warning(parts.join(", ")); else toast.success(parts.join(", "));
      setSelected(new Set());
      setRetryKey((value) => value + 1);
    } catch (bulkError) {
      toast.error(bulkError instanceof ApiError ? bulkError.message : "Unable to update the selected registrations");
    } finally {
      setBulkBusy(false);
    }
  };

  const openNote = (registration: Registration) => {
    setNoteTarget(registration);
    setNoteText(registration.organizerNote?.note ?? "");
  };

  const saveNote = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!noteTarget) return;
    setNoteSaving(true);
    try {
      const result = await api.put<{ note: string | null }>(`/api/organizer/registrations/${noteTarget.id}/note`, { note: noteText });
      setData((current) => current ? {
        ...current,
        registrations: current.registrations.map((item) => item.id === noteTarget.id ? { ...item, organizerNote: result.note ? { note: result.note } : null } : item),
      } : current);
      toast.success(result.note ? "Note saved" : "Note removed");
      setNoteTarget(null);
    } catch (noteError) {
      toast.error(noteError instanceof ApiError ? noteError.message : "Unable to save the note");
    } finally {
      setNoteSaving(false);
    }
  };

  const addAttendee = async (event: React.FormEvent) => {
    event.preventDefault();
    setAdding(true);
    try {
      await api.post("/api/organizer/registrations", {
        eventId,
        fullName: addForm.fullName.trim(),
        email: addForm.email.trim(),
        ...(addForm.phone.trim() ? { phone: addForm.phone.trim() } : {}),
        ...(addForm.companyName.trim() ? { companyName: addForm.companyName.trim() } : {}),
      });
      toast.success(`${addForm.fullName.trim()} was added and confirmed`);
      setAddOpen(false);
      setAddForm({ fullName: "", email: "", phone: "", companyName: "" });
      setPage(1);
      setRetryKey((value) => value + 1);
    } catch (addError) {
      toast.error(addError instanceof ApiError ? addError.message : "Unable to add the attendee");
    } finally {
      setAdding(false);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const query = new URLSearchParams({ eventId });
      if (status !== "ALL") query.set("status", status);
      if (search.trim()) query.set("search", search.trim());
      const blob = await api.download(`/api/organizer/registrations/export?${query}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `registrations-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch (exportError) {
      toast.error(exportError instanceof ApiError ? exportError.message : "Unable to export registrations");
    } finally {
      setExporting(false);
    }
  };

  if (eventsLoading) return <LoadingState label="Loading events..." />;
  if (!events.length) return <EmptyState icon={UserRoundCheck} title="No registration-enabled events" description="Enable the Registration module for an event to manage visitor registrations here." />;
  if (error) return <ErrorState title="Couldn't load registrations" description={error} onRetry={() => setRetryKey((value) => value + 1)} />;

  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Registrations" description="Manage visitor registrations, approvals, capacity and cancellations."
        actions={
          <>
            <Select value={eventId} onValueChange={(value) => { setParams({ eventId: value }); setPage(1); }}>
          <SelectTrigger aria-label="Event" className="w-full lg:w-80"><SelectValue placeholder="Select event" /></SelectTrigger>
          <SelectContent>{events.map((event) => <SelectItem key={event.id} value={event.id}>{event.title}</SelectItem>)}</SelectContent>
        </Select>
            <Button onClick={() => setAddOpen(true)}>
              <UserPlus className="mr-1.5 h-4 w-4" />Add attendee
            </Button>
            <Button variant="outline" onClick={exportCsv} disabled={exporting || !data?.total}>
              <Download className="mr-1.5 h-4 w-4" />{exporting ? "Exporting..." : "Export CSV"}
            </Button>
          </>
        }
      />

      <Dialog open={noteTarget !== null} onOpenChange={(open) => { if (!noteSaving && !open) setNoteTarget(null); }}>
        <DialogContent>
          <form onSubmit={saveNote} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Note for {noteTarget?.fullName}</DialogTitle>
              <DialogDescription>Only your team sees this note. The attendee never does. Leave it empty to remove it.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="registration-note">Note</Label>
              <Textarea id="registration-note" rows={5} maxLength={1000} value={noteText} onChange={(e) => setNoteText(e.target.value)} />
              <p className="text-xs text-muted-foreground">{noteText.length}/1000</p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={noteSaving} onClick={() => setNoteTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={noteSaving}>{noteSaving ? "Saving..." : "Save note"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={addOpen} onOpenChange={(open) => { if (!adding) setAddOpen(open); }}>
        <DialogContent>
          <form onSubmit={addAttendee} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Add attendee</DialogTitle>
              <DialogDescription>For walk-ins, guests and phone bookings. They are confirmed straight away and use up one spot. If the email belongs to an account, they are notified; otherwise this is just a record.</DialogDescription>
            </DialogHeader>
            <div className="space-y-2"><Label htmlFor="add-attendee-name">Full name</Label><Input id="add-attendee-name" required minLength={2} maxLength={120} value={addForm.fullName} onChange={(e) => setAddForm({ ...addForm, fullName: e.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor="add-attendee-email">Email</Label><Input id="add-attendee-email" type="email" required maxLength={254} value={addForm.email} onChange={(e) => setAddForm({ ...addForm, email: e.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor="add-attendee-phone">Phone <span className="text-muted-foreground">(optional)</span></Label><Input id="add-attendee-phone" maxLength={30} value={addForm.phone} onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })} /></div>
            <div className="space-y-2"><Label htmlFor="add-attendee-company">Company <span className="text-muted-foreground">(optional)</span></Label><Input id="add-attendee-company" maxLength={160} value={addForm.companyName} onChange={(e) => setAddForm({ ...addForm, companyName: e.target.value })} /></div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={adding} onClick={() => setAddOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={adding}>{adding ? "Adding..." : "Add attendee"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border bg-card p-4"><p className="text-2xl font-bold">{data?.total ?? 0}</p><p className="text-sm text-muted-foreground">Matching registrations</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-2xl font-bold">{settings?.capacity ?? "∞"}</p><p className="text-sm text-muted-foreground">Capacity</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-2xl font-bold">{settings?.requiresApproval ? "Manual" : "Automatic"}</p><p className="text-sm text-muted-foreground">Approval mode</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-2xl font-bold">{settings?.enabled === false ? "Off" : "On"}</p><p className="text-sm text-muted-foreground">Registration</p></div>
      </div>

      <div className="rounded-xl border bg-card p-4 flex flex-col gap-3 md:flex-row">
        <Input aria-label="Search registrations by name, email or company" className="md:max-w-md" placeholder="Search name, email or company..." value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
        <Select value={status} onValueChange={(value) => { setStatus(value); setPage(1); }}>
          <SelectTrigger aria-label="Filter by status" className="w-full md:w-48"><SelectValue placeholder="Status" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="ALL">All statuses</SelectItem>
            <SelectItem value="PENDING">Pending</SelectItem>
            <SelectItem value="CONFIRMED">Confirmed</SelectItem>
            <SelectItem value="WAITLISTED">Waitlisted</SelectItem>
            <SelectItem value="CANCELLED">Cancelled</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-secondary/40 p-3" role="region" aria-label="Bulk actions">
          <span className="text-sm font-medium">{selected.size} selected</span>
          <Button size="sm" disabled={bulkBusy || pendingSelected === 0} onClick={() => bulkUpdate("CONFIRMED")} title={pendingSelected === 0 ? "None of the selected registrations are pending" : undefined}>
            <CheckCircle2 className="mr-1.5 h-4 w-4" />Approve{pendingSelected ? ` ${pendingSelected}` : ""} pending
          </Button>
          <Button size="sm" variant="outline" disabled={bulkBusy} onClick={() => bulkUpdate("CANCELLED")}>
            <XCircle className="mr-1.5 h-4 w-4" />Cancel selected
          </Button>
          <Button size="sm" variant="ghost" disabled={bulkBusy} onClick={() => setSelected(new Set())}>Clear selection</Button>
        </div>
      )}

      {loading ? <LoadingState label="Loading registrations..." /> : !data?.registrations.length ? (
        <EmptyState icon={UserRoundCheck} title="No registrations found" description={search || status !== "ALL" ? "Try changing your filters." : `No registrations have been submitted for ${selectedEvent?.title ?? "this event"} yet.`} />
      ) : (
        <div className="rounded-xl border bg-card overflow-hidden">
          <div className="overflow-x-auto">
            <StackTable className="w-full">
              <thead className="bg-secondary/50"><tr>
                <th className="w-10 p-4"><Checkbox aria-label="Select all registrations on this page" checked={allSelected} disabled={selectableIds.length === 0} onCheckedChange={(checked) => setSelected(checked ? new Set(selectableIds) : new Set())} /></th>
                <th className="text-left p-4 text-sm font-medium">Visitor</th>
                <th className="text-left p-4 text-sm font-medium">Company</th>
                <th className="text-left p-4 text-sm font-medium">Status</th>
                <th className="text-left p-4 text-sm font-medium">Registered</th>
                <th className="text-right p-4 text-sm font-medium">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-border">
                {data.registrations.map((registration) => (
                  <tr key={registration.id}>
                    <td className="p-4"><Checkbox aria-label={`Select registration for ${registration.fullName}`} checked={selected.has(registration.id)} disabled={registration.status === "CANCELLED"} onCheckedChange={(checked) => toggleSelected(registration.id, checked === true)} /></td>
                    <td className="p-4"><p className="font-medium">{registration.fullName}</p><p className="text-sm text-muted-foreground">{registration.email}{registration.phone ? ` · ${registration.phone}` : ""}</p>{registration.organizerNote?.note && <p className="mt-1 max-w-md truncate text-sm italic text-muted-foreground" title={registration.organizerNote.note}>Note: {registration.organizerNote.note}</p>}</td>
                    <td className="p-4 text-muted-foreground">{registration.companyName || "—"}</td>
                    <td className="p-4"><StatusBadge status={statusBadge(registration.status)} label={registration.status === "WAITLISTED" ? "Waitlisted" : undefined} /></td>
                    <td className="p-4 text-sm text-muted-foreground">{formatDateTime(registration.registeredAt)}</td>
                    <td className="p-4"><div className="flex justify-end gap-2">
                      <Button size="sm" variant="ghost" onClick={() => openNote(registration)} aria-label={`${registration.organizerNote?.note ? "Edit" : "Add"} note for ${registration.fullName}`}><NotebookPen className="mr-1.5 h-4 w-4" />{registration.organizerNote?.note ? "Edit note" : "Add note"}</Button>
                      {registration.status === "PENDING" && <Button size="sm" onClick={() => updateStatus(registration.id, "CONFIRMED")}><CheckCircle2 className="mr-1.5 h-4 w-4" />Approve</Button>}
                      {registration.status !== "CANCELLED" && <Button size="sm" variant="outline" onClick={() => updateStatus(registration.id, "CANCELLED")}><XCircle className="mr-1.5 h-4 w-4" />Cancel</Button>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </StackTable>
          </div>
          <div className="flex items-center justify-between border-t p-4">
            <span className="text-sm text-muted-foreground">Page {page} of {totalPages}</span>
            <div className="flex gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}><ChevronLeft className="h-4 w-4" />Previous</Button><Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next<ChevronRight className="h-4 w-4" /></Button></div>
          </div>
        </div>
      )}

      <div className="rounded-xl border bg-card p-5">
        <div className="flex items-center gap-2"><BarChart3 className="h-5 w-5" /><h2 className="font-semibold">Registration analytics</h2></div>
        <p className="mt-1 text-sm text-muted-foreground">Event-scoped registration performance for the selected event.</p>
        {analyticsLoading ? <div className="mt-4"><LoadingState label="Loading analytics..." /></div> : analytics ? (
          <>
            <div className="mt-4 grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="rounded-lg border p-3"><p className="text-xl font-bold">{analytics.totals.total}</p><p className="text-xs text-muted-foreground">Total</p></div>
              <div className="rounded-lg border p-3"><p className="text-xl font-bold">{analytics.totals.pending}</p><p className="text-xs text-muted-foreground">Pending</p></div>
              <div className="rounded-lg border p-3"><p className="text-xl font-bold">{analytics.totals.confirmed}</p><p className="text-xs text-muted-foreground">Confirmed</p></div>
              <div className="rounded-lg border p-3"><p className="text-xl font-bold">{analytics.totals.cancelled}</p><p className="text-xs text-muted-foreground">Cancelled</p></div>
              <div className="rounded-lg border p-3"><p className="text-xl font-bold">{analytics.approvalRate}%</p><p className="text-xs text-muted-foreground">Confirmation rate</p></div>
            </div>
            <div className="mt-4">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium">Capacity utilization</span>
                <span className="text-muted-foreground">{analytics.capacity.utilization === null ? "Unlimited" : `${analytics.capacity.utilization}% of ${analytics.capacity.configured}`}</span>
              </div>
              {analytics.capacity.utilization !== null && <div className="mt-2 h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, analytics.capacity.utilization)}%` }} /></div>}
            </div>
            {analytics.funnel && (() => {
              const funnel = analytics.funnel;
              const steps = [
                { label: "Registered", value: funnel.registered },
                { label: "Confirmed", value: funnel.confirmed },
                { label: "Bought a ticket", value: funnel.ticketed },
                { label: "Checked in", value: funnel.checkedIn },
              ];
              const base = Math.max(1, funnel.registered);
              return (
                <div className="mt-5">
                  <p className="text-sm font-medium">Registration funnel</p>
                  <p className="text-xs text-muted-foreground">Active registrations only (cancelled ones are left out).</p>
                  <ul className="mt-3 space-y-2">
                    {steps.map((step) => {
                      const percent = Math.round((step.value / base) * 100);
                      return (
                        <li key={step.label}>
                          <div className="flex items-center justify-between text-sm"><span>{step.label}</span><span className="text-muted-foreground">{step.value} · {percent}%</span></div>
                          <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, percent)}%` }} /></div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })()}
            {analytics.bySource && analytics.bySource.some((item) => item.count > 0) && (
              <div className="mt-5">
                <p className="text-sm font-medium">Where registrations came from</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {analytics.bySource.filter((item) => item.count > 0).map((item) => (
                    <span key={item.source} className="rounded-full border px-3 py-1 text-sm">
                      {item.source === "PUBLIC" ? "Visitor sign-up" : item.source === "ORGANIZER" ? "Added by organizer" : "Added by admin"}: <strong>{item.count}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}
            <div className="mt-5">
              <p className="text-sm font-medium">Registrations — last 30 days</p>
              <div className="mt-3 grid grid-cols-10 gap-1 items-end h-24">
                {analytics.trend.map((point) => {
                  const max = Math.max(1, ...analytics.trend.map((item) => item.registrations));
                  return <div key={point.date} title={`${point.date}: ${point.registrations}`} className="flex h-full flex-col justify-end"><div className="rounded-t bg-primary/70" style={{ height: `${Math.max(4, (point.registrations / max) * 100)}%` }} /></div>;
                })}
              </div>
              <div className="mt-2 flex justify-between text-xs text-muted-foreground"><span>{analytics.trend[0]?.date}</span><span>{analytics.trend.at(-1)?.date}</span></div>
            </div>
          </>
        ) : <p className="mt-4 text-sm text-muted-foreground">Analytics are unavailable for this event.</p>}
      </div>

      <div className="rounded-xl border bg-card p-5">
        <div className="flex items-center gap-2"><Mail className="h-5 w-5" /><h2 className="font-semibold">Emailed report</h2></div>
        <p className="mt-1 text-sm text-muted-foreground">Get the full registrations CSV in your inbox automatically, at 8:00 AM India time. It is sent only to your own account and stops when the event ends.</p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="grid gap-2">
            <Label htmlFor="report-frequency">How often</Label>
            <Select value={reportFrequency} onValueChange={(value) => setReportFrequency(value as "DAILY" | "WEEKLY")}>
              <SelectTrigger id="report-frequency" className="w-48"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="DAILY">Every day</SelectItem>
                <SelectItem value="WEEKLY">Every Monday</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button size="sm" onClick={() => saveReport(true)} disabled={reportBusy || !eventId}>{report?.enabled ? "Update schedule" : report ? "Turn back on" : "Schedule report"}</Button>
          {report && <Button size="sm" variant="outline" onClick={sendReportNow} disabled={reportBusy}>Email me a copy now</Button>}
          {report?.enabled && <Button size="sm" variant="outline" onClick={() => saveReport(false)} disabled={reportBusy}>Pause</Button>}
          {report && <Button size="sm" variant="ghost" onClick={removeReport} disabled={reportBusy}>Remove</Button>}
        </div>
        {report && (
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            {report.enabled ? `Next report: ${formatDateTime(report.nextRunAt)}.` : "Paused."}
            {report.lastSentAt ? ` Last sent ${formatDateTime(report.lastSentAt)}.` : ""}
          </p>
        )}
        {report?.lastError && <p className="mt-2 text-sm text-destructive" role="alert">Last problem: {report.lastError}</p>}
      </div>

      <div className="rounded-xl border bg-card p-5">
        <div className="flex items-center gap-2"><Settings2 className="h-5 w-5" /><h2 className="font-semibold">Registration settings</h2></div>
        <p className="mt-1 text-sm text-muted-foreground">Control who can register and what happens when the event fills up.</p>
        {settingsLoading ? <LoadingState label="Loading settings..." /> : settingsDraft && <div className="mt-4 space-y-4 text-sm">
          <div className="flex items-center justify-between gap-4"><Label htmlFor="reg-enabled">Registration open</Label><Switch id="reg-enabled" checked={settingsDraft.enabled} onCheckedChange={(checked) => setSettingsDraft({ ...settingsDraft, enabled: checked })} /></div>
          <div className="flex items-center justify-between gap-4"><Label htmlFor="reg-approval">Approve each registration manually</Label><Switch id="reg-approval" checked={settingsDraft.requiresApproval} onCheckedChange={(checked) => setSettingsDraft({ ...settingsDraft, requiresApproval: checked })} /></div>
          <div className="grid gap-2 sm:max-w-xs"><Label htmlFor="reg-capacity">Capacity <span className="text-muted-foreground">(empty for unlimited)</span></Label><Input id="reg-capacity" type="number" min={1} inputMode="numeric" value={settingsDraft.capacity} onChange={(e) => setSettingsDraft({ ...settingsDraft, capacity: e.target.value })} /></div>
          <div className="flex items-start justify-between gap-4"><div><Label htmlFor="reg-waitlist">Waitlist when full</Label><p className="text-xs text-muted-foreground">People who register after capacity is reached join a queue and are moved up automatically, oldest first, when a seat frees up.</p></div><Switch id="reg-waitlist" checked={settingsDraft.waitlistEnabled} onCheckedChange={(checked) => setSettingsDraft({ ...settingsDraft, waitlistEnabled: checked })} /></div>
          <Button size="sm" onClick={saveSettings} disabled={settingsSaving}>{settingsSaving ? "Saving…" : "Save settings"}</Button>
        </div>}
      </div>
    </div>
  );
}
