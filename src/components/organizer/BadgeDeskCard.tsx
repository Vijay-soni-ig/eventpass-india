import { useState, type FormEvent } from "react";
import { siteOrigin } from "@/lib/nativeApp";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, MonitorSmartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/apiClient";
import { timeAgo } from "@/lib/liveMap";

interface Desk { id: string; name: string; lastSeenAt: string | null; printed: number }

const errorText = (err: unknown) => (err instanceof Error ? err.message : "We couldn't save that. Please try again.");

/** Asks for a name, then gives the link once. */
function AddDeskDialog({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [copied, setCopied] = useState(false);
  const add = useMutation({
    mutationFn: () => api.post<{ token: string }>(`/api/organizer/badge-desks/${eventId}`, { name: name.trim() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["badge-desks", eventId] }),
  });
  const link = add.data ? `${siteOrigin()}/badge-desk#${add.data.token}` : "";
  const submit = (event: FormEvent) => { event.preventDefault(); if (name.trim() && !add.isPending) add.mutate(); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { toast.error("Could not copy the link. Select it and copy it yourself."); }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !add.isPending && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{link ? "Open this link at the desk" : "Add a badge desk"}</DialogTitle>
          <DialogDescription>{link ? "Copy it now. For your safety we show it only once." : "A computer or tablet with a camera and a badge printer."}</DialogDescription>
        </DialogHeader>
        {link ? (
          <div className="space-y-5">
            <div className="flex gap-2">
              <Input readOnly value={link} aria-label="Link for the badge desk" onFocus={(event) => event.target.select()} className="font-mono text-xs" />
              <Button type="button" onClick={() => void copy()}>{copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}{copied ? "Copied" : "Copy"}</Button>
            </div>
            <ol className="list-decimal space-y-2 pl-5 text-sm">
              <li>Log out of ExhibitTix on the desk's computer. The link works without a login.</li>
              <li>Open the link and allow the camera. A hand scanner works too.</li>
              <li>Print one badge as a test. To print without a question each time, start Chrome with <span className="font-mono">--kiosk-printing</span>.</li>
            </ol>
            <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Done</Button></DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-5" noValidate>
            <div className="space-y-2">
              <Label htmlFor="desk-name">Where is it?</Label>
              <Input id="desk-name" value={name} maxLength={60} placeholder="For example Gate 1" onChange={(event) => setName(event.target.value)} aria-invalid={add.isError} aria-describedby={add.isError ? "desk-error" : undefined} />
              {add.isError && <p id="desk-error" role="alert" className="text-sm text-destructive-ink">{errorText(add.error)}</p>}
            </div>
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={add.isPending}>Cancel</Button>
              <Button type="submit" disabled={!name.trim() || add.isPending}>{add.isPending ? "Adding..." : "Add desk"}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The self-service badge desks of an event: visitors scan their ticket and take their badge, without staff. */
export default function BadgeDeskCard({ eventId, canEdit }: { eventId: string; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const { data } = useQuery({ queryKey: ["badge-desks", eventId], queryFn: () => api.get<{ desks: Desk[] }>(`/api/organizer/badge-desks/${eventId}`), refetchInterval: 60_000 });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/api/organizer/badge-desks/${eventId}/${id}`),
    onSuccess: () => { toast.success("The desk's link no longer works."); void queryClient.invalidateQueries({ queryKey: ["badge-desks", eventId] }); },
    onError: (err) => toast.error(errorText(err)),
  });
  if (!data || (!canEdit && data.desks.length === 0)) return null;
  const askRemove = async (desk: Desk) => {
    if (await confirm({ title: `Remove ${desk.name}?`, description: "Its link stops working at once. You can add a new desk at any time.", confirmLabel: "Remove desk", destructive: true })) remove.mutate(desk.id);
  };

  return (
    <div className="rounded-xl border border-border bg-card p-5" data-testid="badge-desk-card">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="flex items-center gap-2 font-semibold"><MonitorSmartphone className="h-5 w-5 text-primary" aria-hidden="true" />Self-service badge desk</h2>
          <p className="mt-1 text-sm text-muted-foreground">Visitors scan their ticket and print their own badge, one per ticket. Your staff still check them in at the entrance.</p>
        </div>
        {canEdit && <Button variant="outline" onClick={() => setAdding(true)}>Add a desk</Button>}
      </div>
      {data.desks.length > 0 && (
        <ul className="mt-4 divide-y divide-border border-t border-border" aria-label="Badge desks">
          {data.desks.map((desk) => (
            <li key={desk.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{desk.name}</p>
                <p className="text-sm text-muted-foreground">{desk.lastSeenAt ? `${desk.printed} ${desk.printed === 1 ? "badge" : "badges"} printed, last used ${timeAgo(desk.lastSeenAt)}` : "Not opened yet"}</p>
              </div>
              {canEdit && <Button variant="ghost" size="icon" aria-label={`Remove ${desk.name}`} disabled={remove.isPending} onClick={() => void askRemove(desk)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>}
            </li>
          ))}
        </ul>
      )}
      {adding && <AddDeskDialog eventId={eventId} onClose={() => setAdding(false)} />}
    </div>
  );
}
