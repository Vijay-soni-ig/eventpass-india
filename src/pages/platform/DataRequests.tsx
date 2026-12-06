import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api } from "@/lib/apiClient";

interface AdminDataRequest {
  id: string; status: "PENDING" | "COMPLETED" | "REJECTED"; reason: string | null; adminNote: string | null;
  createdAt: string; resolvedAt: string | null;
  user: { id: string; email: string; fullName: string | null; userType: string };
}

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

export default function PlatformDataRequests() {
  const confirm = useConfirm();
  const [requests, setRequests] = useState<AdminDataRequest[] | null>(null);
  const [rejecting, setRejecting] = useState<AdminDataRequest | null>(null);
  const [note, setNote] = useState("");

  const load = useCallback(() => api.get<{ requests: AdminDataRequest[] }>("/api/platform/data-requests").then((r) => setRequests(r.requests)).catch((e) => toast.error(message(e, "Could not load requests"))), []);
  useEffect(() => { void load(); }, [load]);

  const complete = async (r: AdminDataRequest) => {
    const ok = await confirm({ title: `Erase ${r.user.email}?`, description: "Their name, email and phone are removed and they are signed out. Payment and tax records are kept without their identity. This cannot be undone.", confirmLabel: "Erase account" });
    if (!ok) return;
    try { await api.post(`/api/platform/data-requests/${r.id}/complete`); toast.success("Account erased"); await load(); }
    catch (e) { toast.error(message(e, "Could not complete the request")); }
  };

  const reject = async () => {
    if (!rejecting) return;
    try { await api.post(`/api/platform/data-requests/${rejecting.id}/reject`, { note }); toast.success("Request declined"); setRejecting(null); setNote(""); await load(); }
    catch (e) { toast.error(message(e, "Could not decline the request")); }
  };

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Data requests" />
      <PageHeader title="Data requests" description="Account erasure requests from people under India's DPDP Act. Review each one before completing it." />
      {requests === null ? <p className="text-sm text-muted-foreground">Loading...</p> : requests.length === 0 ? <p className="text-sm text-muted-foreground">No requests yet.</p> : (
        <div className="space-y-3">
          {requests.map((r) => (
            <Card key={r.id}>
              <CardContent className="flex flex-wrap items-start justify-between gap-4 p-4">
                <div className="space-y-1">
                  <p className="font-medium">{r.user.fullName ?? r.user.email} <span className="text-sm font-normal text-muted-foreground">({r.user.userType})</span></p>
                  <p className="text-sm text-muted-foreground">{r.user.email} · requested {new Date(r.createdAt).toLocaleDateString("en-IN")}</p>
                  {r.reason && <p className="text-sm">Reason: {r.reason}</p>}
                  {r.adminNote && <p className="text-sm text-muted-foreground">Note: {r.adminNote}</p>}
                </div>
                {r.status === "PENDING" ? (
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setRejecting(r)}>Decline</Button>
                    <Button variant="destructive" onClick={() => complete(r)}>Erase account</Button>
                  </div>
                ) : <Badge variant="secondary">{r.status === "COMPLETED" ? "Completed" : "Declined"}</Badge>}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <Dialog open={rejecting !== null} onOpenChange={(open) => { if (!open) { setRejecting(null); setNote(""); } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Decline request</DialogTitle></DialogHeader>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} placeholder="Why is this being declined? (required)" />
          <DialogFooter><Button onClick={reject} disabled={!note.trim()}>Decline request</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
