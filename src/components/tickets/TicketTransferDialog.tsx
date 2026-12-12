import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/apiClient";

/**
 * Gives an unused ticket to another EventPass account. The ticket leaves the holder's list and
 * gets a new QR code, so this is a hand-over, not a copy; the dialog says so before it happens.
 */
export function TicketTransferDialog({ ticketId, eventTitle }: { ticketId: string; eventTitle: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");

  const send = useMutation({
    mutationFn: () => api.post<{ transferred: boolean; toName: string }>(`/api/event-tickets/${ticketId}/transfer`, { email: email.trim() }),
    onSuccess: (result) => {
      toast.success(`Ticket sent to ${result.toName}.`);
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["event-tickets", "mine"] });
      void queryClient.removeQueries({ queryKey: ["event-ticket", ticketId] });
      void queryClient.removeQueries({ queryKey: ["event-ticket-qr", ticketId] });
      navigate("/my-tickets");
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't send the ticket. Please try again."),
  });

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (next) { setEmail(""); setError(""); } }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="print:hidden"><Send className="mr-2 h-4 w-4" aria-hidden="true" />Send to someone else</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Send this ticket to someone else</DialogTitle>
          <DialogDescription>
            Your ticket for {eventTitle} moves to their EventPass account. Your copy stops working and they get a new QR code, so this can't be undone.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!email.trim()) return setError("Enter the email address they signed up with.");
            setError("");
            send.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={`transfer-email-${ticketId}`}>Their EventPass email</Label>
            <Input id={`transfer-email-${ticketId}`} type="email" value={email} maxLength={254} onChange={(e) => { setEmail(e.target.value); setError(""); }} autoComplete="off" placeholder="friend@example.com" />
            <p className="text-xs text-muted-foreground">They need an account with this email. If they don't have one yet, ask them to sign up first.</p>
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={send.isPending}>Cancel</Button>
            <Button type="submit" disabled={send.isPending}>{send.isPending ? "Sending…" : "Send ticket"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
