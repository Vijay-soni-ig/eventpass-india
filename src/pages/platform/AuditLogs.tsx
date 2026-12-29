import { PhoneFilters } from "@/components/ui/phone-filters";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { ScrollText, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { exportAuditLogsCsv } from "@/lib/platformExports";
import { usePlatformAuditLogs } from "@/hooks/platform/usePlatformAdmin";
import { formatDateTime } from "@/lib/dateFormat";
import { auditActionLabel } from "@/lib/auditActionLabel";

const PAGE_SIZE = 25;

/** Filter text that settles after a short pause in typing, so each key does not start a request. */
function useSettled(value: string, delay = 300) {
  const [settled, setSettled] = useState(value.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value.trim()), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

export default function PlatformAuditLogs() {
  const [actionInput, setActionInput] = useState("");
  const [entityInput, setEntityInput] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const action = useSettled(actionInput);
  const entityType = useSettled(entityInput);
  useEffect(() => setPage(1), [action, entityType, from, to]);

  const [exporting, setExporting] = useState(false);
  const rangeInvalid = !!from && !!to && from > to;
  const handleExport = async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (action) params.set("action", action);
      if (entityType) params.set("entityType", entityType);
      if (!rangeInvalid && from) params.set("from", from);
      if (!rangeInvalid && to) params.set("to", to);
      const count = await exportAuditLogsCsv(params);
      toast.success(`Exported ${count.toLocaleString("en-IN")} audit entries`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't export audit logs");
    } finally {
      setExporting(false);
    }
  };
  const { data, isLoading, isError, refetch } = usePlatformAuditLogs({
    action: action || undefined,
    entityType: entityType || undefined,
    // An inverted range is not sent; the message below explains it and the list keeps its last result.
    from: rangeInvalid ? undefined : from || undefined,
    to: rangeInvalid ? undefined : to || undefined,
    page,
    pageSize: PAGE_SIZE,
  });
  const logs = data?.logs ?? [];
  const total = data?.total ?? 0;
  const currentPage = data?.page ?? 1;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <PageHeader title="Audit logs" description="Who did what on the platform, and when" />

      <div className="flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Filter audit logs by action" placeholder="Action contains… (e.g. suspended, platform.)" className="pl-9" value={actionInput} onChange={(e) => setActionInput(e.target.value)} />
        </div>
        <PhoneFilters>
          <Input aria-label="Filter audit logs by entity type" placeholder="Entity type contains… (e.g. Organizer)" className="lg:w-64" value={entityInput} onChange={(e) => setEntityInput(e.target.value)} />
          <div className="flex items-center gap-2">
            <Input type="date" aria-label="From date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="w-40" />
            <span className="text-sm text-muted-foreground">to</span>
            <Input type="date" aria-label="To date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="w-40" />
          </div>
          <Button variant="outline" onClick={handleExport} disabled={exporting || total === 0}>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" />{exporting ? "Exporting..." : "Export CSV"}
          </Button>
        </PhoneFilters>
      </div>
      {rangeInvalid && <p role="alert" className="text-sm text-destructive">The start date must be before the end date.</p>}

      {isLoading ? (
        <LoadingState label="Loading audit logs..." />
      ) : isError || !data ? (
        <ErrorState description="Couldn't load audit logs." onRetry={() => refetch()} />
      ) : logs.length === 0 ? (
        <EmptyState icon={ScrollText} title="No matching audit activity" />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="divide-y divide-border">
            {logs.map((log) => (
              <div key={log.id} className="p-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-medium text-sm">{auditActionLabel(log.action)}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {log.entityType}
                      {log.entityId ? ` · ${log.entityId.slice(0, 8)}` : ""}
                      {log.actorUser ? ` · by ${log.actorUser.fullName ?? log.actorUser.email}` : " · system"}
                    </p>
                  </div>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">{formatDateTime(log.createdAt)}</span>
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-primary hover:underline">Details</summary>
                  <p className="mt-2 font-mono text-xs text-muted-foreground">{log.action}</p>
                  {log.metadata !== null && log.metadata !== undefined && (
                    <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-muted/50 p-3 text-xs">{JSON.stringify(log.metadata, null, 2)}</pre>
                  )}
                </details>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-3 border-t border-border p-4 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground" aria-live="polite">
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, total)} of {total.toLocaleString("en-IN")} events
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</Button>
              <span className="text-sm text-muted-foreground">Page {currentPage} of {totalPages}</span>
              <Button variant="outline" size="sm" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>Next</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
