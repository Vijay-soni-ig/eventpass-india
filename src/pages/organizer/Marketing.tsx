import { SectionTabs } from "@/components/organizer/SectionTabs";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageHeader } from "@/components/ui/page-header";
import { Megaphone, MessageCircle, Plus, Send, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { LoadingState } from "@/components/ui/loading-state";
import { ErrorState } from "@/components/ui/error-state";
import { EmptyState } from "@/components/ui/empty-state";
import { useAllEvents } from "@/hooks/useEvents";
import {
  useCancelWhatsAppCampaign,
  useCreateWhatsAppCampaign,
  useSendWhatsAppCampaign,
  useWhatsAppAudienceSize,
  useWhatsAppCampaigns,
  type WhatsAppCampaign,
} from "@/hooks/organizer/useWhatsAppCampaigns";
import { AUDIENCE_LABEL, campaignDelivery, campaignStatus } from "@/lib/campaignStatus";
import { formatDateTime } from "@/lib/dateFormat";
import { toast } from "sonner";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import AttendeeMessageCard from "@/components/organizer/AttendeeMessageCard";

function AudienceSize({ eventId, audience }: { eventId: string; audience: WhatsAppCampaign["audience"] }) {
  const { data, isLoading, isError } = useWhatsAppAudienceSize(eventId, audience);
  if (isLoading) return <p className="text-sm text-muted-foreground">Counting who this reaches…</p>;
  if (isError || !data) return null;
  const who = AUDIENCE_LABEL[audience].toLowerCase();
  const people = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;
  if (data.total === 0) {
    return <p className="text-sm text-warning-ink" role="status">There are no {who} for this event yet, so nobody would get this.</p>;
  }
  if (data.optedIn === 0) {
    return (
      <p className="text-sm text-warning-ink" role="status">
        Nobody can receive this yet: {people(data.total)} in {who}, but none opted in to WhatsApp updates.
      </p>
    );
  }
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
      Reaches {people(data.optedIn)} of {data.total} in {who}. Only people who opted in to WhatsApp updates get campaign messages.
    </p>
  );
}

export default function Marketing() {
  const { user } = useAuth();
  const canManage = hasOrganizerPermission(user?.roles, "whatsappCampaign:manage");
  const canMessage = hasOrganizerPermission(user?.roles, "event:update");
  const { data, isLoading: eventsLoading, isError: eventsError, refetch: refetchEvents } = useAllEvents();
  const events = data?.events ?? [];
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("eventId");
  const selectedEventId = requested && events.some((event) => event.id === requested) ? requested : events[0]?.id;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [audience, setAudience] = useState<WhatsAppCampaign["audience"]>("CONFIRMED_REGISTRATIONS");
  const campaigns = useWhatsAppCampaigns(selectedEventId);
  const create = useCreateWhatsAppCampaign();
  const send = useSendWhatsAppCampaign();
  const cancel = useCancelWhatsAppCampaign();
  const confirm = useConfirm();

  const setEventId = (id: string) => setSearchParams((current) => { current.set("eventId", id); return current; }, { replace: true });
  const reset = () => { setName(""); setMessage(""); setAudience("CONFIRMED_REGISTRATIONS"); setOpen(false); };
  const save = async () => {
    if (!selectedEventId || name.trim().length < 2 || !message.trim()) return;
    try {
      await create.mutateAsync({ eventId: selectedEventId, name: name.trim(), message: message.trim(), audience });
      toast.success("Campaign saved as a draft. Review it, then send it.");
      reset();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create campaign.");
    }
  };
  const doSend = async (c: WhatsAppCampaign) => {
    const ok = await confirm({
      title: `Send “${c.name}”?`,
      description: `The WhatsApp message goes to everyone in ${AUDIENCE_LABEL[c.audience].toLowerCase()} who opted in to WhatsApp updates. Messages can't be recalled once they are delivered.`,
      confirmLabel: "Send campaign",
      cancelLabel: "Not yet",
    });
    if (!ok) return;
    try {
      const r = await send.mutateAsync(c.id);
      toast.success(`Sending to ${r.queuedRecipients} ${r.queuedRecipients === 1 ? "person" : "people"}.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send campaign.");
    }
  };
  const doDiscard = async (c: WhatsAppCampaign) => {
    const ok = await confirm({
      title: `Discard “${c.name}”?`,
      description: "This draft will not be sent. You can't bring it back.",
      confirmLabel: "Discard draft",
      cancelLabel: "Keep draft",
      destructive: true,
    });
    if (!ok) return;
    try {
      await cancel.mutateAsync(c.id);
      toast.success("Draft discarded.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not discard the draft.");
    }
  };

  if (eventsLoading) return <LoadingState label="Loading events..." />;
  if (eventsError) return <ErrorState title="Couldn’t load events" description="We couldn’t load your events, so marketing campaigns are unavailable. Please try again." onRetry={() => refetchEvents()} />;
  if (!events.length) return <EmptyState icon={Megaphone} title="Create an event first" description="Marketing campaigns are tied to an event." />;

  return (
    <div className="space-y-6">
      <SectionTabs group="promote" />
      <PageHeader
        title="Marketing"
        description="Message the people registered for or holding tickets to your events, in the app and by email, or send WhatsApp updates."
        actions={canManage ? <Button onClick={() => setOpen((v) => !v)}><Plus className="mr-2 h-4 w-4" />New campaign</Button> : undefined}
      />

      <div className="grid gap-2 sm:max-w-md">
        <Label htmlFor="marketing-event">Event</Label>
        <Select value={selectedEventId} onValueChange={setEventId}>
          <SelectTrigger id="marketing-event" aria-label="Event"><SelectValue placeholder="Select an event" /></SelectTrigger>
          <SelectContent>
            {events.map((event) => <SelectItem key={event.id} value={event.id}>{event.title}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {canMessage && selectedEventId && <AttendeeMessageCard eventId={selectedEventId} />}

      {canManage && open && selectedEventId && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-4">
          <h2 className="font-semibold">New campaign</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="campaign-name">Campaign name</Label>
              <Input id="campaign-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Opening-day reminder" maxLength={120} />
              <p className="text-xs text-muted-foreground">Only your team sees the name.</p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="campaign-audience">Send to</Label>
              <Select value={audience} onValueChange={(value) => setAudience(value as WhatsAppCampaign["audience"])}>
                <SelectTrigger id="campaign-audience"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="CONFIRMED_REGISTRATIONS">{AUDIENCE_LABEL.CONFIRMED_REGISTRATIONS}</SelectItem>
                  <SelectItem value="TICKET_HOLDERS">{AUDIENCE_LABEL.TICKET_HOLDERS}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <AudienceSize eventId={selectedEventId} audience={audience} />
          <div className="grid gap-2">
            <Label htmlFor="campaign-message">Message</Label>
            <Textarea id="campaign-message" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={2000} rows={5} placeholder="Share an event update…" />
            <p className="text-xs text-muted-foreground">{message.length}/2000</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={reset}>Cancel</Button>
            <Button onClick={save} disabled={create.isPending || name.trim().length < 2 || !message.trim()}>{create.isPending ? "Saving…" : "Save draft"}</Button>
          </div>
        </div>
      )}

      {campaigns.isLoading ? (
        <LoadingState label="Loading campaigns..." />
      ) : campaigns.isError ? (
        <ErrorState title="Couldn't load campaigns" description="Please try again." onRetry={() => campaigns.refetch()} />
      ) : campaigns.data?.campaigns.length ? (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="border-b border-border px-4 py-3"><h2 className="font-semibold">Campaigns</h2></div>
          <ul className="divide-y divide-border">
            {campaigns.data.campaigns.map((c) => {
              const status = campaignStatus(c);
              const delivery = campaignDelivery(c);
              return (
                <li key={c.id} className="p-4 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-medium">{c.name}</h3>
                      <StatusBadge status={status.badge} label={status.label} />
                      <span className="text-xs text-muted-foreground">{AUDIENCE_LABEL[c.audience]}</span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground line-clamp-2">{c.message}</p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {delivery ?? `Created ${formatDateTime(c.createdAt)}`}
                    </p>
                  </div>
                  {canManage && c.status === "DRAFT" && (
                    <div className="flex shrink-0 gap-2">
                      <Button variant="ghost" size="sm" onClick={() => doDiscard(c)} disabled={cancel.isPending}><Trash2 className="mr-2 h-4 w-4" />Discard</Button>
                      <Button size="sm" onClick={() => doSend(c)} disabled={send.isPending}><Send className="mr-2 h-4 w-4" />Send</Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <EmptyState icon={MessageCircle} title="No campaigns yet" description="Write a draft, check who it reaches, then send it to people who opted in to WhatsApp updates." />
      )}
    </div>
  );
}
