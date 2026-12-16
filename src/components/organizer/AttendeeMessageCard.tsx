import { useCallback, useEffect, useState } from "react";
import { Send, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime } from "@/lib/dateFormat";

interface Overview {
  messages: Array<{ id: string; subject: string; body: string; recipientCount: number; createdAt: string }>;
  audienceSize: number;
  remainingToday: number;
}

const SUBJECT_MAX = 100;
const BODY_MAX = 1500;

/** A note to everyone with a ticket or confirmed registration for the event: in-app and by email. */
export default function AttendeeMessageCard({ eventId }: { eventId: string }) {
  const confirm = useConfirm();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get<Overview>(`/api/event-messages?eventId=${eventId}`).then(setOverview).catch(() => setOverview(null));
  }, [eventId]);
  useEffect(() => { setOverview(null); load(); }, [load]);

  const send = async () => {
    setError(null);
    const people = overview?.audienceSize ?? 0;
    const ok = await confirm({
      title: "Send this message?",
      description: `It goes to ${people} ${people === 1 ? "person" : "people"} with a ticket or confirmed registration, in the app and by email. It can't be recalled.`,
      confirmLabel: "Send message",
      cancelLabel: "Not yet",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const result = await api.post<{ recipientCount: number }>("/api/event-messages", { eventId, subject: subject.trim(), message: message.trim() });
      toast.success(`Sent to ${result.recipientCount} ${result.recipientCount === 1 ? "person" : "people"}.`);
      setSubject("");
      setMessage("");
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "We couldn't send the message. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!overview) return null;
  const canSend = overview.audienceSize > 0 && overview.remainingToday > 0 && subject.trim() && message.trim() && !busy;

  return (
    <section className="rounded-xl border border-border bg-card p-5 space-y-4" aria-labelledby="attendee-message-title">
      <div>
        <h2 id="attendee-message-title" className="font-semibold">Message your attendees</h2>
        <p className="text-sm text-muted-foreground">
          Tell ticket holders and confirmed registrations about a change, such as a new gate or a delay. Links aren't allowed, and you can send {overview.remainingToday} more in the next 24 hours.
        </p>
      </div>
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
        {overview.audienceSize === 0 ? "Nobody has a ticket or confirmed registration yet." : `Reaches ${overview.audienceSize} ${overview.audienceSize === 1 ? "person" : "people"}.`}
      </p>
      <div className="grid gap-2">
        <Label htmlFor="attendee-message-subject">Subject</Label>
        <Input id="attendee-message-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={SUBJECT_MAX} placeholder="Entry gate changed for tomorrow" />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="attendee-message-body">Message</Label>
        <Textarea id="attendee-message-body" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={BODY_MAX} rows={4} />
        <p className="text-xs text-muted-foreground">{message.length}/{BODY_MAX}</p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button onClick={send} disabled={!canSend}><Send className="mr-2 h-4 w-4" aria-hidden="true" />{busy ? "Sending..." : "Send message"}</Button>
      {overview.messages.length > 0 && (
        <div className="border-t border-border pt-3">
          <h3 className="text-sm font-medium mb-2">Sent so far</h3>
          <ul className="space-y-2 text-sm">
            {overview.messages.slice(0, 5).map((item) => (
              <li key={item.id}>
                <span className="font-medium">{item.subject}</span>
                <span className="text-muted-foreground"> · {item.recipientCount} {item.recipientCount === 1 ? "person" : "people"} · {formatDateTime(item.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
