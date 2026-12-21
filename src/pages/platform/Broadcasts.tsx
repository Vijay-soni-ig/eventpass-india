import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Megaphone } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/ui/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { PlatformBreadcrumb } from "@/components/platform/PlatformBreadcrumb";
import { api, ApiError } from "@/lib/apiClient";
import { formatShortDate } from "@/lib/dateFormat";

interface Broadcast { id: string; audience: string; title: string; message: string; recipientCount: number; createdAt: string }

/** Super Admin: send one announcement to every organizer or every exhibitor (in-app and email). Plain text, 3 per audience per day. */
export default function PlatformBroadcasts() {
  const queryClient = useQueryClient();
  const [audience, setAudience] = useState<"organizers" | "exhibitors">("organizers");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [reviewing, setReviewing] = useState(false);

  const history = useQuery({ queryKey: ["platform-broadcasts"], queryFn: () => api.get<{ broadcasts: Broadcast[]; dailyLimit: number }>("/api/platform/broadcasts") });
  const preview = useQuery({ queryKey: ["platform-broadcast-preview", audience], queryFn: () => api.get<{ recipients: number }>(`/api/platform/broadcasts/preview?audience=${audience}`) });
  const recipients = preview.data?.recipients ?? 0;

  const send = useMutation({
    mutationFn: () => api.post("/api/platform/broadcasts", { audience, title: title.trim(), message: message.trim(), confirmRecipients: recipients }),
    onSuccess: () => {
      toast.success(`Announcement sent to ${recipients} ${audience}.`);
      setTitle(""); setMessage(""); setReviewing(false);
      queryClient.invalidateQueries({ queryKey: ["platform-broadcasts"] });
      queryClient.invalidateQueries({ queryKey: ["platform-broadcast-preview"] });
    },
    onError: (err) => { setReviewing(false); toast.error(err instanceof ApiError ? err.message : "The announcement could not be sent"); },
  });

  const ready = title.trim().length >= 3 && message.trim().length >= 10 && recipients > 0;

  return (
    <div className="space-y-6">
      <PlatformBreadcrumb page="Announcements" />
      <PageHeader title="Announcements" description="Send one message to every organizer or every exhibitor. They get it in the app and by email. Plain text only, no links." />
      <section className="bg-card border border-border rounded-xl p-4 space-y-4 max-w-2xl">
        <div className="space-y-1.5">
          <Label htmlFor="bc-audience">Send to</Label>
          <Select value={audience} onValueChange={(v) => { setAudience(v as "organizers" | "exhibitors"); setReviewing(false); }}>
            <SelectTrigger id="bc-audience" className="w-60"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="organizers">All organizers</SelectItem>
              <SelectItem value="exhibitors">All exhibitors</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">{preview.isLoading ? "Counting people..." : `${recipients} ${recipients === 1 ? "person" : "people"} will receive it.`}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bc-title">Title</Label>
          <Input id="bc-title" value={title} maxLength={120} onChange={(e) => { setTitle(e.target.value); setReviewing(false); }} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="bc-message">Message</Label>
          <Textarea id="bc-message" rows={5} value={message} maxLength={1000} onChange={(e) => { setMessage(e.target.value); setReviewing(false); }} />
        </div>
        {!reviewing ? (
          <Button onClick={() => setReviewing(true)} disabled={!ready}>Review before sending</Button>
        ) : (
          <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-3" role="region" aria-label="Review announcement">
            <p className="text-sm">This goes to <strong>{recipients} {audience}</strong> and can't be taken back.</p>
            <p className="text-sm font-medium">{title.trim()}</p>
            <p className="text-sm whitespace-pre-wrap">{message.trim()}</p>
            <div className="flex gap-2">
              <Button onClick={() => send.mutate()} disabled={send.isPending}>{send.isPending ? "Sending..." : "Send announcement"}</Button>
              <Button variant="outline" onClick={() => setReviewing(false)} disabled={send.isPending}>Edit</Button>
            </div>
          </div>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="text-base font-semibold">Sent so far</h2>
        {history.isLoading ? (
          <LoadingState label="Loading announcements..." />
        ) : history.isError || !history.data ? (
          <ErrorState description="Couldn't load past announcements." onRetry={() => history.refetch()} />
        ) : history.data.broadcasts.length === 0 ? (
          <EmptyState icon={Megaphone} title="Nothing sent yet" description="Announcements you send appear here." />
        ) : (
          <ul className="bg-card border border-border rounded-xl divide-y divide-border">
            {history.data.broadcasts.map((b) => (
              <li key={b.id} className="p-4 text-sm space-y-0.5">
                <p className="font-medium">{b.title}</p>
                <p className="text-xs text-muted-foreground">To {b.recipientCount} {b.audience} · {formatShortDate(b.createdAt)}</p>
                <p className="whitespace-pre-wrap">{b.message}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
