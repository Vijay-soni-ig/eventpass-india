import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api } from "@/lib/apiClient";

interface DataRequest { id: string; type: string; status: "PENDING" | "COMPLETED" | "REJECTED"; reason: string | null; createdAt: string; resolvedAt: string | null }

const statusLabel = { PENDING: "Pending review", COMPLETED: "Completed", REJECTED: "Declined" } as const;

/** DPDP data rights: download my data, request erasure of my account. */
export default function PrivacyDataCard() {
  const confirm = useConfirm();
  const [requests, setRequests] = useState<DataRequest[]>([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"export" | "erase" | "withdraw" | null>(null);

  const load = () => api.get<{ requests: DataRequest[] }>("/api/auth/data-requests").then((r) => setRequests(r.requests)).catch(() => undefined);
  useEffect(() => { void load(); }, []);

  const pending = requests.find((r) => r.status === "PENDING");

  const download = async () => {
    setBusy("export");
    try {
      const blob = await api.download("/api/auth/data-export");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "my-exhibittix-data.json";
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not download your data");
    } finally {
      setBusy(null);
    }
  };

  const requestErasure = async () => {
    const ok = await confirm({
      title: "Ask us to erase your account?",
      description: "Once we approve it, your name, email and phone are removed and you are signed out everywhere. You can take the request back until then.",
      confirmLabel: "Send request",
      cancelLabel: "Keep my account",
      destructive: true,
    });
    if (!ok) return;
    setBusy("erase");
    try {
      await api.post("/api/auth/data-requests", { reason: reason.trim() || undefined });
      setReason("");
      toast.success("Request sent. We will review it and confirm by email.");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send the request");
    } finally {
      setBusy(null);
    }
  };

  const withdraw = async () => {
    setBusy("withdraw");
    try {
      await api.delete("/api/auth/data-requests/pending");
      toast.success("Request taken back. Your account stays as it is.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not take the request back");
    } finally {
      await load();
      setBusy(null);
    }
  };

  return (
    <Card className="lg:col-span-2">
      <CardHeader>
        <CardTitle>Your data</CardTitle>
        <CardDescription>Download a copy of what we hold about you, or ask us to erase your account.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">Your profile, tickets and orders as a JSON file.</p>
          <Button variant="outline" onClick={download} disabled={busy !== null}>{busy === "export" ? "Preparing..." : "Download my data"}</Button>
        </div>
        <div className="space-y-3 border-t pt-5">
          <Label htmlFor="erasure-reason">Erase my account</Label>
          <p className="text-sm text-muted-foreground">Your name, email and phone are removed and you are signed out everywhere. Payment and tax records are kept as the law requires, without your identity. This cannot be undone.</p>
          {pending ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm font-medium">Your erasure request from {new Date(pending.createdAt).toLocaleDateString("en-IN")} is pending review.</p>
              <Button variant="outline" onClick={withdraw} disabled={busy !== null}>{busy === "withdraw" ? "Taking it back..." : "Take back my request"}</Button>
            </div>
          ) : (
            <>
              <Textarea id="erasure-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} rows={2} placeholder="Reason (optional)" />
              <Button variant="destructive" onClick={requestErasure} disabled={busy !== null}>{busy === "erase" ? "Sending..." : "Request erasure"}</Button>
            </>
          )}
          {requests.filter((r) => r.status !== "PENDING").map((r) => (
            <p key={r.id} className="text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleDateString("en-IN")}: {statusLabel[r.status]}</p>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
