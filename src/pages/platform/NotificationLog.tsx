import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BellRing } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { api } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";

interface Delivery { id: string; channel: string; status: string; attempts: number; lastError: string | null; createdAt: string; sentAt: string | null; eventType: string; recipient: { id: string; email: string } }
interface Page { deliveries: Delivery[]; total: number; page: number; pageSize: number; last7Days: Record<string, number> }

const LIMIT = 25;

/** Super Admin: did the emails and notices we meant to send actually go out? Newest first. */
export default function PlatformNotificationLog() {
  const [status, setStatus] = useState("all");
  const [channel, setChannel] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
  if (status !== "all") params.set("status", status);
  if (channel !== "all") params.set("channel", channel);
  if (search.trim().length >= 3) params.set("search", search.trim());
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["platform-notification-log", status, channel, search.trim(), page],
    queryFn: () => api.get<Page>(`/api/platform/notification-log?${params.toString()}`),
  });
  const lastPage = Math.max(1, Math.ceil((data?.total ?? 0) / LIMIT));
  const summary = data ? Object.entries(data.last7Days).map(([s, n]) => `${n} ${s.toLowerCase()}`).join(" · ") : "";

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Notification log" />
      <PageHeader title="Notification log" description="Every email and in-app notice the platform tried to send, and whether it went out." />
      {summary && <p className="text-sm text-muted-foreground">Last 7 days: {summary}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
          <SelectTrigger className="w-40" aria-label="Status"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="FAILED">Failed</SelectItem>
            <SelectItem value="PENDING">Pending</SelectItem>
            <SelectItem value="SENT">Sent</SelectItem>
            <SelectItem value="DELIVERED">Delivered</SelectItem>
          </SelectContent>
        </Select>
        <Select value={channel} onValueChange={(v) => { setChannel(v); setPage(1); }}>
          <SelectTrigger className="w-40" aria-label="Channel"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All channels</SelectItem>
            <SelectItem value="EMAIL">Email</SelectItem>
            <SelectItem value="IN_APP">In-app</SelectItem>
            <SelectItem value="PUSH">Push</SelectItem>
          </SelectContent>
        </Select>
        <Input className="w-64" aria-label="Recipient" placeholder="Recipient email (3+ letters)" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      </div>
      {isLoading ? (
        <LoadingState label="Loading notifications..." />
      ) : isError || !data ? (
        <ErrorState description="Couldn't load the notification log." onRetry={() => refetch()} />
      ) : data.deliveries.length === 0 ? (
        <EmptyState icon={BellRing} title="Nothing matches" description="Try another status or channel." />
      ) : (
        <ul className="bg-card border border-border rounded-xl divide-y divide-border">
          {data.deliveries.map((d) => (
            <li key={d.id} className="p-4 text-sm space-y-0.5">
              <p className="font-medium break-all">{d.recipient.email}</p>
              <p className="text-xs text-muted-foreground">{d.eventType} · {d.channel} · <span className={d.status === "FAILED" ? "text-destructive font-medium" : ""}>{d.status}</span> · {formatShortDate(d.createdAt)}{d.attempts > 1 ? ` · ${d.attempts} tries` : ""}</p>
              {d.lastError && <p className="text-xs text-destructive break-words">{d.lastError}</p>}
            </li>
          ))}
        </ul>
      )}
      {data && data.total > LIMIT && (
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
