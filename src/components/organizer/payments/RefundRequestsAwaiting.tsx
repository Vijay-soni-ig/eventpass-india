import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { refundFeeNote } from "@/lib/refundFee";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/money";

interface RefundRequestRow {
  id: string;
  kind: "TICKET" | "STALL";
  reason: string;
  createdAt: string;
  requesterName: string | null;
  requesterEmail: string;
  amount: string | number;
  gatewayFeeAmount?: string | number;
  collectedForOrganizerId?: string | null;
  title: string;
  item: string;
}

const QUERY_KEY = ["organizer-refund-requests"];

/**
 * Visitors and exhibitors asking for their money back. Approving starts the normal refund (the same
 * one the Refund button uses); declining needs a reason the requester will read. Shows nothing when
 * nothing is waiting.
 */
export function RefundRequestsAwaiting({ canManage }: { canManage: boolean }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [declining, setDeclining] = useState<RefundRequestRow | null>(null);
  const [note, setNote] = useState("");
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api.get<{ requests: RefundRequestRow[] }>("/api/organizer/payments/refund-requests?status=pending").then((r) => r.requests),
    refetchInterval: 60_000,
  });

  const decide = useMutation({
    mutationFn: ({ id, decision, note: text }: { id: string; decision: "APPROVE" | "DECLINE"; note?: string }) =>
      api.post(`/api/organizer/payments/refund-requests/${id}/decision`, { decision, note: text }),
    onSuccess: (_result, { decision }) => {
      toast.success(decision === "APPROVE" ? "Refund started. The requester has been told." : "Request declined. The requester has been told.");
      setDeclining(null);
    },
    onError: (err) => toast.error("Could not save your decision", { description: err instanceof ApiError ? err.message : "Please try again." }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ["organizer-payments"] });
    },
  });

  const requests = query.data ?? [];
  if (requests.length === 0) return null;

  const onApprove = async (request: RefundRequestRow) => {
    const ok = await confirm({
      title: "Approve this refund?",
      description: `${formatMoney(Number(request.amount))} goes back to ${request.requesterName ?? request.requesterEmail}'s original payment method${request.kind === "TICKET" ? " and their ticket stops working" : " and the stall is released"}. This can't be undone.`,
      details: refundFeeNote(request) ? <p>{refundFeeNote(request)}</p> : undefined,
      confirmLabel: "Approve refund",
    });
    if (ok) decide.mutate({ id: request.id, decision: "APPROVE" });
  };

  return (
    <Card className="border-warning/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Undo2 className="h-5 w-5 text-primary" aria-hidden="true" />
          {requests.length === 1 ? "1 refund request" : `${requests.length} refund requests`}
        </CardTitle>
        <CardDescription>Check each request against your refund policy, then approve or decline it. The person is told either way.</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {requests.map((request) => {
            const busy = decide.isPending && decide.variables?.id === request.id;
            return (
              <li key={request.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1 text-sm">
                  <p className="font-medium">{request.requesterName ?? request.requesterEmail} · {request.item} · {request.title}</p>
                  <p className="whitespace-pre-line text-muted-foreground">"{request.reason}"</p>
                  <p className="text-xs text-muted-foreground">Asked {formatDateTime(request.createdAt)} · {formatMoney(Number(request.amount))} paid</p>
                </div>
                {canManage && (
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => onApprove(request)} disabled={busy}>{busy && decide.variables?.decision === "APPROVE" ? "Approving…" : "Approve"}</Button>
                    <Button size="sm" variant="outline" onClick={() => { setNote(""); setDeclining(request); }} disabled={busy}>Decline</Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
      <Dialog open={!!declining} onOpenChange={(open) => { if (!open) setDeclining(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Decline this refund request</DialogTitle>
            <DialogDescription>{declining?.requesterName ?? declining?.requesterEmail} will see your reason.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="decline-note">Reason</Label>
            <Textarea id="decline-note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeclining(null)}>Cancel</Button>
            <Button type="button" disabled={!note.trim() || decide.isPending} onClick={() => declining && decide.mutate({ id: declining.id, decision: "DECLINE", note: note.trim() })}>
              {decide.isPending ? "Declining…" : "Decline request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
