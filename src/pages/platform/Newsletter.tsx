import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Newspaper } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { api } from "@/lib/apiClient";
import { downloadCsv, toCsv } from "@/lib/csv";
import { fetchAllPages } from "@/lib/fetchAllPages";
import { formatShortDate } from "@/lib/dateFormat";

type Subscriber = { id: string; email: string; source: string; consentText: string; consentAt: string; unsubscribedAt: string | null; createdAt: string; unsubscribeUrl: string | null };
interface Page { items: Subscriber[]; total: number; page: number; limit: number; counts: { subscribed: number; unsubscribed: number } }

const LIMIT = 50;

/** Super Admin: people who signed up for guides and product updates. Export the list for the newsletter tool. */
export default function PlatformNewsletter() {
  const [status, setStatus] = useState("subscribed");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["platform-newsletter", status, page],
    queryFn: () => api.get<Page>(`/api/platform/newsletter?page=${page}&limit=${LIMIT}&status=${status}`),
  });
  const total = data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / LIMIT));

  const handleExport = async () => {
    setExporting(true);
    try {
      // Only people who are subscribed are exported, whatever is on screen: an unsubscribed address must never be mailed.
      const { items } = await fetchAllPages<Subscriber>(async (p) => {
        const res = await api.get<Page>(`/api/platform/newsletter?page=${p}&limit=200&status=subscribed`);
        return { items: res.items, total: res.total };
      }, 25);
      downloadCsv(`newsletter-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(items, [
        { key: "email", label: "Email" }, { key: "source", label: "Source" }, { key: "consentAt", label: "Consent given" },
        { key: "unsubscribeUrl", label: "Unsubscribe link" },
      ]));
      toast.success(`Exported ${items.length.toLocaleString("en-IN")} subscribers`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't export subscribers");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Newsletter" />
      <PageHeader
        title="Newsletter subscribers"
        description="People who ticked the box to get guides and product updates by email. The export lists subscribed people only."
        actions={<Button variant="outline" onClick={handleExport} disabled={exporting || (data?.counts.subscribed ?? 0) === 0}><Download className="mr-2 h-4 w-4" aria-hidden="true" />{exporting ? "Exporting..." : "Export CSV"}</Button>}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
          <SelectTrigger className="w-48" aria-label="Status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="subscribed">Subscribed</SelectItem>
            <SelectItem value="unsubscribed">Unsubscribed</SelectItem>
            <SelectItem value="all">Everyone</SelectItem>
          </SelectContent>
        </Select>
        {data && <p className="text-sm text-muted-foreground">{data.counts.subscribed} subscribed · {data.counts.unsubscribed} unsubscribed</p>}
      </div>
      {isLoading ? (
        <LoadingState label="Loading subscribers..." />
      ) : isError || !data ? (
        <ErrorState description="Couldn't load subscribers." onRetry={() => refetch()} />
      ) : data.items.length === 0 ? (
        <EmptyState icon={Newspaper} title="No subscribers here yet" description="They appear when someone uses the sign-up form on the guides or organizer pages." />
      ) : (
        <ul className="bg-card border border-border rounded-xl divide-y divide-border">
          {data.items.map((s) => (
            <li key={s.id} className="p-4 text-sm space-y-0.5">
              <p className="font-medium break-all">{s.email}</p>
              <p className="text-xs text-muted-foreground">
                {s.unsubscribedAt ? `Unsubscribed ${formatShortDate(s.unsubscribedAt)}` : `Subscribed ${formatShortDate(s.consentAt)}`} · from {s.source.replace(/_/g, " ")}
              </p>
            </li>
          ))}
        </ul>
      )}
      {!isLoading && !isError && total > LIMIT && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span aria-live="polite">Page {page} of {lastPage}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <Button variant="outline" size="sm" disabled={page >= lastPage} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
}
