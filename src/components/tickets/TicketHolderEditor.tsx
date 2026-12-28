import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, User } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/apiClient";

/**
 * Who a ticket is for. The buyer can put a guest's name (and email) on an
 * unused ticket of an upcoming event, so the organizer's visitor list and the
 * gate's search show the person who is actually coming. The QR code stays the
 * same.
 */
export function TicketHolderEditor({ ticketId, name, email, canEdit }: { ticketId: string; name: string; email: string; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(name);
  const [draftEmail, setDraftEmail] = useState(email);
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: () => api.patch(`/api/event-tickets/${ticketId}/holder`, {
      attendeeName: draftName.trim(),
      ...(draftEmail.trim() && draftEmail.trim().toLowerCase() !== email.toLowerCase() ? { attendeeEmail: draftEmail.trim() } : {}),
    }),
    onSuccess: () => {
      toast.success(`This ticket is now for ${draftName.trim()}.`);
      setEditing(false);
      void queryClient.invalidateQueries({ queryKey: ["event-ticket", ticketId] });
      void queryClient.invalidateQueries({ queryKey: ["event-tickets", "mine"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't save the name. Please try again."),
  });

  if (!editing) {
    return (
      <div className="flex gap-2">
        <User className="mt-0.5 h-4 w-4 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Attendee</p>
          <p className="font-medium">{name}</p>
          {canEdit && (
            <Button type="button" variant="link" className="h-auto min-h-11 p-0 text-xs md:min-h-6" onClick={() => { setDraftName(name); setDraftEmail(email); setError(""); setEditing(true); }}>
              <Pencil className="mr-1 h-3 w-3" aria-hidden="true" />
              Change who this ticket is for
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form
      className="space-y-3 rounded-lg border border-border p-3 sm:col-span-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (draftName.trim().length < 2) return setError("Enter the guest's full name.");
        setError("");
        save.mutate();
      }}
    >
      <p className="text-sm font-medium">Who is this ticket for?</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`holder-name-${ticketId}`}>Full name</Label>
          <Input id={`holder-name-${ticketId}`} value={draftName} maxLength={200} onChange={(e) => setDraftName(e.target.value)} autoComplete="name" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`holder-email-${ticketId}`}>Email <span className="text-muted-foreground">(optional)</span></Label>
          <Input id={`holder-email-${ticketId}`} type="email" value={draftEmail} maxLength={254} onChange={(e) => setDraftEmail(e.target.value)} autoComplete="email" />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">The QR code stays the same. Send them this ticket, or show it at the entrance for them.</p>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setEditing(false)} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" size="sm" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</Button>
      </div>
    </form>
  );
}
