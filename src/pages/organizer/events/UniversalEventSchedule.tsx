import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CalendarClock, Clock, MapPin, Pencil, Plus, Users, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/loading-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/hooks/useAuth";
import { useEvent } from "@/hooks/useEvents";
import { useEventModules, useEventParticipants, useSetEventModule } from "@/hooks/organizer/useEventParticipants";
import { useCancelEventSession, useEventSessions, useSaveEventSession, type EventSession } from "@/hooks/organizer/useEventSessions";
import { hasOrganizerPermission } from "@/lib/permissions";
import UniversalEventWorkspaceNav from "@/components/organizer/events/UniversalEventWorkspaceNav";
import { EventPageHeader } from "@/components/organizer/events/EventWorkspaceHeader";

const SELECT_CLASS = "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm";

interface SessionForm {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  description: string;
  speakerIds: string[];
  published: boolean;
  cancelled: boolean;
}

const dayKey = (value: string | null | undefined) => (value ? value.slice(0, 10) : "");

/** Every day from the event's first to its last, as YYYY-MM-DD. */
function eventDays(startDate: string | null | undefined, endDate: string | null | undefined): string[] {
  const first = dayKey(startDate);
  if (!first) return [];
  const last = dayKey(endDate) || first;
  const days: string[] = [];
  for (let day = new Date(`${first}T00:00:00Z`); days.length < 60 && day.toISOString().slice(0, 10) <= last; day.setUTCDate(day.getUTCDate() + 1)) {
    days.push(day.toISOString().slice(0, 10));
  }
  return days;
}

function dayLabel(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "14:30" → "2:30 PM". */
function clockLabel(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return `${((hours + 11) % 12) + 1}:${String(minutes).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

/**
 * The event's schedule: talks, workshops and performances with their times, rooms and speakers. Sessions switched
 * to "Show on event page" appear in the schedule on the event page. Exhibitions reach this page through their
 * workspace tabs too (their opening hours and day plans stay under Page content).
 */
export default function UniversalEventSchedule() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const canEdit = hasOrganizerPermission(user?.roles, "event:update");
  const confirm = useConfirm();
  const { data: event, isLoading, isError, refetch } = useEvent(id);
  const modules = useEventModules(id);
  const setModule = useSetEventModule(id);
  const enabled = useMemo(() => new Set((modules.data ?? []).filter((item) => item.enabled).map((item) => item.moduleType)), [modules.data]);
  const sessionsOn = enabled.has("SESSIONS");
  const speakersOn = enabled.has("SPEAKERS");
  const sessions = useEventSessions(id, sessionsOn);
  const speakers = useEventParticipants(id, "SPEAKER", "", "ACTIVE", 1, "name", "asc", sessionsOn && speakersOn && canEdit, 100);
  const save = useSaveEventSession(id);
  const remove = useCancelEventSession(id);

  const days = useMemo(() => eventDays(event?.startDate, event?.endDate), [event?.startDate, event?.endDate]);
  const emptyForm = (): SessionForm => ({ title: "", date: days[0] ?? "", startTime: "10:00", endTime: "11:00", room: "", description: "", speakerIds: [], published: true, cancelled: false });
  const [editing, setEditing] = useState<EventSession | null>(null);
  const [form, setForm] = useState<SessionForm | null>(null);

  const byDay = useMemo(() => {
    const groups = new Map<string, EventSession[]>();
    for (const session of sessions.data?.sessions ?? []) {
      const day = dayKey(session.date);
      groups.set(day, [...(groups.get(day) ?? []), session]);
    }
    return [...groups.entries()];
  }, [sessions.data]);

  const openCreate = () => { setEditing(null); setForm(emptyForm()); };
  const openEdit = (session: EventSession) => {
    setEditing(session);
    setForm({
      title: session.title,
      date: dayKey(session.date),
      startTime: session.startTime,
      endTime: session.endTime,
      room: session.room ?? "",
      description: session.description ?? "",
      speakerIds: session.speakers.map((speaker) => speaker.participant.id),
      published: session.status === "PUBLISHED",
      cancelled: session.status === "CANCELLED",
    });
  };
  const close = () => { setForm(null); setEditing(null); };

  const submit = async (submitEvent: React.FormEvent) => {
    submitEvent.preventDefault();
    if (!form) return;
    if (!form.title.trim()) { toast.error("Enter a title"); return; }
    if (!form.date) { toast.error("Pick the day"); return; }
    if (!form.startTime || !form.endTime) { toast.error("Enter the start and end time"); return; }
    if (form.endTime <= form.startTime) { toast.error("The session must end after it starts"); return; }
    try {
      await save.mutateAsync({
        id: editing?.id,
        data: {
          title: form.title.trim(),
          description: form.description.trim() || undefined,
          date: form.date,
          startTime: form.startTime,
          endTime: form.endTime,
          timezone: event?.timezone || undefined,
          room: form.room.trim() || undefined,
          status: form.cancelled ? "CANCELLED" : form.published ? "PUBLISHED" : "DRAFT",
          speakerIds: speakersOn ? form.speakerIds : [],
        },
      });
      toast.success(editing ? "Session updated" : "Session added");
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save the session");
    }
  };

  // The server keeps a session once made: removing it marks it cancelled, which takes it off the event page.
  // Editing it and switching Cancelled off brings it back.
  const cancelSession = async (session: EventSession) => {
    const ok = await confirm({
      title: `Cancel "${session.title}"?`,
      description: "It comes off the event page and stays here marked cancelled. To bring it back, edit it and switch Cancelled off.",
      confirmLabel: "Cancel session",
      cancelLabel: "Keep session",
      destructive: true,
    });
    if (!ok) return;
    remove.mutate(session.id, {
      onSuccess: () => { toast.success("Session cancelled"); if (editing?.id === session.id) close(); },
      onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't cancel the session"),
    });
  };

  const turnOnSessions = () => setModule.mutate(
    { moduleType: "SESSIONS", enabled: true },
    {
      onSuccess: () => toast.success("Sessions turned on"),
      onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't turn on Sessions"),
    },
  );

  if (isLoading) return <LoadingState label="Loading event..." />;
  if (isError || !event) {
    return <ErrorState title="Event not found" description="This event could not be loaded or you do not have access to it." onRetry={() => refetch()} />;
  }

  // Days the organizer can pick: the event's own, plus any day a session already sits on (if the dates moved).
  const dayOptions = [...new Set([...days, ...(form?.date ? [form.date] : [])])].sort();
  const speakerList = speakers.data?.items ?? [];
  const busy = save.isPending;

  return (
    <div className="space-y-6">
      <EventPageHeader event={event} section="Schedule" />
      <UniversalEventWorkspaceNav eventId={event.id} />

      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold">Schedule</h2>
            <p className="text-sm text-muted-foreground">
              Sessions with times, rooms and speakers. Sessions switched to Show on event page appear in the event's schedule.
              {event.exhibition && " Opening hours and day plans stay under Page content."}
            </p>
          </div>
          {canEdit && sessionsOn && !form && <Button onClick={openCreate}><Plus className="mr-2 h-4 w-4" />Add session</Button>}
        </div>

        {modules.isLoading ? (
          <LoadingState label="Loading schedule..." />
        ) : !sessionsOn ? (
          <div className="rounded-xl border border-dashed p-8 text-center">
            <h3 className="font-semibold">Sessions is off for this event</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {canEdit ? "Turn it on to add talks, workshops or performances with their times, rooms and speakers." : "Ask an organizer with edit access to turn it on."}
            </p>
            {canEdit && <Button className="mt-4" onClick={turnOnSessions} disabled={setModule.isPending}>Turn on Sessions</Button>}
          </div>
        ) : (
          <>
            {form && canEdit && (
              <form onSubmit={submit} className="space-y-4 rounded-xl border bg-card p-5" aria-label={editing ? "Edit session" : "Add session"} noValidate>
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{editing ? `Edit ${editing.title}` : "Add session"}</h3>
                  <Button type="button" variant="ghost" onClick={close}>Cancel</Button>
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="session-title">Title</Label>
                    <Input id="session-title" value={form.title} maxLength={250} required onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Opening keynote" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="session-day">Day</Label>
                    {dayOptions.length > 0 ? (
                      <select id="session-day" className={SELECT_CLASS} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })}>
                        {dayOptions.map((day) => <option key={day} value={day}>{dayLabel(day)}</option>)}
                      </select>
                    ) : (
                      <Input id="session-day" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="session-room">Room or stage <span className="text-muted-foreground">(optional)</span></Label>
                    <Input id="session-room" value={form.room} maxLength={200} onChange={(e) => setForm({ ...form, room: e.target.value })} placeholder="e.g. Main stage" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="session-start">Starts</Label>
                    <Input id="session-start" type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="session-end">Ends</Label>
                    <Input id="session-end" type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
                  </div>
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="session-description">Description <span className="text-muted-foreground">(optional)</span></Label>
                    <Textarea id="session-description" rows={3} maxLength={10000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                  </div>
                </div>

                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">Speakers</legend>
                  {!speakersOn ? (
                    <p className="text-sm text-muted-foreground">Turn on Speakers in <Link className="text-primary hover:underline" to={`/organizer/events/${event.id}/participants`}>Participants</Link> to pick speakers.</p>
                  ) : speakers.isLoading ? (
                    <p className="text-sm text-muted-foreground">Loading speakers...</p>
                  ) : speakerList.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No speakers yet. Add them in <Link className="text-primary hover:underline" to={`/organizer/events/${event.id}/participants`}>Participants</Link>.</p>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {speakerList.map((speaker) => {
                        const checked = form.speakerIds.includes(speaker.id);
                        return (
                          <label key={speaker.id} htmlFor={`session-speaker-${speaker.id}`} className="flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2 text-sm">
                            <Checkbox
                              id={`session-speaker-${speaker.id}`}
                              checked={checked}
                              onCheckedChange={(value) => setForm({ ...form, speakerIds: value ? [...form.speakerIds, speaker.id] : form.speakerIds.filter((speakerId) => speakerId !== speaker.id) })}
                            />
                            <span className="min-w-0">
                              <span className="block font-medium">{speaker.name}</span>
                              {(speaker.title || speaker.organization) && <span className="block text-muted-foreground">{[speaker.title, speaker.organization].filter(Boolean).join(" · ")}</span>}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </fieldset>

                <div className="flex flex-wrap items-center gap-6">
                  <div className="flex items-center gap-2">
                    <Switch id="session-published" checked={form.published && !form.cancelled} disabled={form.cancelled} onCheckedChange={(value) => setForm({ ...form, published: value })} />
                    <Label htmlFor="session-published">Show on event page</Label>
                  </div>
                  {editing && (
                    <div className="flex items-center gap-2">
                      <Switch id="session-cancelled" checked={form.cancelled} onCheckedChange={(value) => setForm({ ...form, cancelled: value })} />
                      <Label htmlFor="session-cancelled">Cancelled</Label>
                    </div>
                  )}
                </div>
                <Button type="submit" disabled={busy}>{busy ? "Saving..." : editing ? "Save changes" : "Add session"}</Button>
              </form>
            )}

            {sessions.isLoading ? (
              <LoadingState label="Loading sessions..." />
            ) : sessions.isError ? (
              <ErrorState title="Couldn't load sessions" description={sessions.error instanceof Error ? sessions.error.message : "Check your connection and try again."} onRetry={() => sessions.refetch()} />
            ) : byDay.length === 0 ? (
              <EmptyState icon={CalendarClock} title="No sessions yet" description={canEdit ? "Add the first talk, workshop or performance to build the schedule." : "Sessions appear here once an organizer adds them."} />
            ) : (
              <div className="space-y-6">
                {byDay.map(([day, items]) => (
                  <section key={day} aria-labelledby={`schedule-day-${day}`} className="space-y-3">
                    <h3 id={`schedule-day-${day}`} className="font-semibold">{dayLabel(day)}</h3>
                    <ul className="grid gap-3">
                      {items.map((session) => (
                        <li key={session.id} className="rounded-xl border bg-card p-4" data-testid="schedule-session">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h4 className={`font-medium ${session.status === "CANCELLED" ? "line-through" : ""}`}>{session.title}</h4>
                                {session.status === "DRAFT" && <StatusBadge status="draft" label="Not on event page" />}
                                {session.status === "CANCELLED" && <StatusBadge status="cancelled" label="Cancelled" />}
                              </div>
                              <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                                <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4" aria-hidden="true" />{clockLabel(session.startTime)} – {clockLabel(session.endTime)}</span>
                                {session.room && <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4" aria-hidden="true" />{session.room}</span>}
                                {session.speakers.length > 0 && <span className="inline-flex items-center gap-1.5"><Users className="h-4 w-4" aria-hidden="true" />{session.speakers.map((speaker) => speaker.participant.name).join(", ")}</span>}
                              </p>
                            </div>
                            {canEdit && (
                              <div className="flex gap-2">
                                <Button size="sm" variant="outline" onClick={() => openEdit(session)}><Pencil className="mr-1 h-4 w-4" />Edit</Button>
                                {session.status !== "CANCELLED" && <Button size="sm" variant="ghost" onClick={() => void cancelSession(session)} disabled={remove.isPending}><XCircle className="mr-1 h-4 w-4" />Cancel</Button>}
                              </div>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
