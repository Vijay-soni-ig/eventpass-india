import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/apiClient";

export interface MyRefundRequest {
  id: string;
  kind: "TICKET" | "STALL";
  eventTicketId: string | null;
  participationId: string | null;
  status: "PENDING" | "APPROVED" | "DECLINED" | "WITHDRAWN";
  reason: string;
  decisionNote: string | null;
}

const QUERY_KEY = ["refund-requests", "mine"];

/** The newest request that answers this ticket or stall, or none. */
function pickRequest(requests: MyRefundRequest[], target: { eventTicketId?: string; participationId?: string }): MyRefundRequest | undefined {
  return requests.find((request) => (target.eventTicketId ? request.eventTicketId === target.eventTicketId : request.participationId === target.participationId));
}

/**
 * Ask the organizer for a refund on one paid ticket or a paid stall. The organizer decides; this
 * never refunds by itself, and the dialog says so. Shows where an earlier request stands instead of
 * offering a second one.
 */
export function RefundRequestAction({ eventTicketId, participationId, eventTitle }: { eventTicketId?: string; participationId?: string; eventTitle: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const query = useQuery({ queryKey: QUERY_KEY, queryFn: () => api.get<{ requests: MyRefundRequest[] }>("/api/refund-requests/mine").then((r) => r.requests) });
  const existing = pickRequest(query.data ?? [], { eventTicketId, participationId });
  const what = eventTicketId ? "ticket" : "stall";

  const refresh = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  const send = useMutation({
    mutationFn: () => api.post("/api/refund-requests", { ...(eventTicketId ? { eventTicketId } : { participationId }), reason: reason.trim() }),
    onSuccess: () => {
      toast.success("Request sent. The organizer will reply here and by email.");
      setOpen(false);
      void refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't send your request. Please try again."),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api.post(`/api/refund-requests/${id}/withdraw`, {}),
    onSuccess: () => { toast.success("Request withdrawn."); void refresh(); },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Couldn't withdraw the request."),
    onSettled: () => void refresh(),
  });

  if (existing?.status === "PENDING") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm print:hidden">
        <span className="text-muted-foreground" role="status">Refund requested. Waiting for the organizer.</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => withdraw.mutate(existing.id)} disabled={withdraw.isPending}>Withdraw</Button>
      </div>
    );
  }
  if (existing?.status === "APPROVED") {
    return <p className="text-sm text-muted-foreground" role="status">Refund approved. It's on its way to your original payment method.</p>;
  }

  return (
    <div className="space-y-1 print:hidden">
      {existing?.status === "DECLINED" && (
        <p className="text-sm text-muted-foreground" role="status">
          The organizer declined your last request{existing.decisionNote ? `: "${existing.decisionNote}"` : "."}
        </p>
      )}
      <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (next) { setReason(""); setError(""); } }}>
        <DialogTrigger asChild>
          <Button type="button" variant="outline" size="sm"><Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />{existing?.status === "DECLINED" ? "Ask again" : "Request a refund"}</Button>
        </DialogTrigger>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Request a refund</DialogTitle>
            <DialogDescription>
              The organizer of {eventTitle} decides whether to refund this {what}, following their refund policy. If they approve, the money goes back to your original payment method{eventTicketId ? " and this ticket stops working" : " and the stall is released"}.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim().length < 5) return setError("Tell the organizer why in a few words.");
              setError("");
              send.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="refund-reason">Why are you asking?</Label>
              <Textarea id="refund-reason" value={reason} maxLength={1000} rows={4} onChange={(e) => { setReason(e.target.value); setError(""); }} />
            </div>
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={send.isPending}>Cancel</Button>
              <Button type="submit" disabled={send.isPending}>{send.isPending ? "Sending…" : "Send request"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
