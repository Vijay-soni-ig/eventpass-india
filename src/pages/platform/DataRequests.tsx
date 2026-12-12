import { useEffect, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api } from "@/lib/apiClient";
import { cn } from "@/lib/utils";
import { formatShortDate } from "@/lib/dateFormat";
import { ShieldCheck } from "lucide-react";

type RequestStatus = "PENDING" | "COMPLETED" | "REJECTED";

interface AdminDataRequest {
  id: string; status: RequestStatus; reason: string | null; adminNote: string | null;
  createdAt: string; resolvedAt: string | null;
  user: { id: string; email: string; fullName: string | null; userType: string };
}

interface DataRequestsPage {
  requests: AdminDataRequest[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<RequestStatus, number>;
}

const TABS: { value: RequestStatus; label: string }[] = [
  { value: "PENDING", label: "Pending" },
  { value: "COMPLETED", label: "Completed" },
  { value: "REJECTED", label: "Declined" },
];
const PAGE_SIZE = 25;

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export default function PlatformDataRequests() {
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RequestStatus>("PENDING");
  const [page, setPage] = useState(1);
  const [rejecting, setRejecting] = useState<AdminDataRequest | null>(null);
  const [note, setNote] = useState("");
  useEffect(() => setPage(1), [status]);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["platform-data-requests", status, page],
    queryFn: () => api.get<DataRequestsPage>(`/api/platform/data-requests?status=${status}&page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["platform-data-requests"] });

  const completeMutation = useMutation({
    mutationFn: (id: string) => api.post(`/api/platform/data-requests/${id}/complete`),
    onSuccess: () => { toast.success("Account erased"); void refresh(); },
    onError: (e) => toast.error(message(e, "Could not complete the request")),
  });
  const rejectMutation = useMutation({
    mutationFn: ({ id, note: text }: { id: string; note: string }) => api.post(`/api/platform/data-requests/${id}/reject`, { note: text }),
    onSuccess: () => { toast.success("Request declined"); setRejecting(null); setNote(""); void refresh(); },
    onError: (e) => toast.error(message(e, "Could not decline the request")),
  });

  const complete = async (r: AdminDataRequest) => {
    const ok = await confirm({ title: `Erase ${r.user.email}?`, description: "Their name, email and phone are removed and they are signed out. Payment and tax records are kept without their identity. This cannot be undone.", confirmLabel: "Erase account" });
    if (ok) completeMutation.mutate(r.id);
  };

  const requests = data?.requests ?? [];
  const total = data?.total ?? 0;
  const currentPage = data?.page ?? 1;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Data requests" />
      <PageHeader title="Data requests" description="Account erasure requests from people under India's DPDP Act. Review each one before completing it." />

      <div role="group" aria-label="Request status" className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <Button key={tab.value} type="button" size="sm" variant={status === tab.value ? "default" : "outline"} aria-pressed={status === tab.value} onClick={() => setStatus(tab.value)}>
            {tab.label}{data ? ` (${data.counts[tab.value]})` : ""}
          </Button>
        ))}
      </div>
      {status === "PENDING" && total > 0 && <p className="text-sm text-muted-foreground">The request that has waited longest is first.</p>}

      {isLoading ? (
        <LoadingState label="Loading requests..." />
      ) : isError || !data ? (
        <ErrorState description="Couldn't load data requests." onRetry={() => refetch()} />
      ) : requests.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={status === "PENDING" ? "No pending requests" : "Nothing here yet"} />
      ) : (
        <div className="space-y-3">
          {requests.map((r) => (
            <Card key={r.id}>
              <CardContent className="flex flex-wrap items-start justify-between gap-4 p-4">
                <div className="space-y-1">
                  <p className="font-medium">{r.user.fullName ?? r.user.email} <span className="text-sm font-normal text-muted-foreground">({r.user.userType})</span></p>
                  <p className="text-sm text-muted-foreground">
                    {r.user.email} · requested {formatShortDate(r.createdAt)}
                    {r.resolvedAt ? ` · ${r.status === "COMPLETED" ? "completed" : "declined"} ${formatShortDate(r.resolvedAt)}` : ""}
                  </p>
                  {r.reason && <p className="text-sm">Reason: {r.reason}</p>}
                  {r.adminNote && <p className="text-sm text-muted-foreground">Note: {r.adminNote}</p>}
                </div>
                {r.status === "PENDING" ? (
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setRejecting(r)}>Decline</Button>
                    <Button variant="destructive" onClick={() => complete(r)} disabled={completeMutation.isPending}>Erase account</Button>
                  </div>
                ) : <Badge variant="secondary" className={cn(r.status === "REJECTED" && "text-muted-foreground")}>{r.status === "COMPLETED" ? "Completed" : "Declined"}</Badge>}
              </CardContent>
            </Card>
          ))}
          <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-sm text-muted-foreground" aria-live="polite">
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, total)} of {total.toLocaleString("en-IN")} requests
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>Previous</Button>
              <span className="text-sm text-muted-foreground">Page {currentPage} of {totalPages}</span>
              <Button variant="outline" size="sm" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>Next</Button>
            </div>
          </div>
        </div>
      )}

      <Dialog open={rejecting !== null} onOpenChange={(open) => { if (!open) { setRejecting(null); setNote(""); } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Decline request</DialogTitle></DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} placeholder="Why is this being declined? (required)" aria-label="Reason for declining" />
          <DialogFooter>
            <Button onClick={() => rejecting && rejectMutation.mutate({ id: rejecting.id, note })} disabled={!note.trim() || rejectMutation.isPending}>
              {rejectMutation.isPending ? "Declining..." : "Decline request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
