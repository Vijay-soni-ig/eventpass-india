import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, Flag, MessageSquare, Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import UniversalEventWorkspaceNav from "@/components/organizer/events/UniversalEventWorkspaceNav";
import { EventPageHeader } from "@/components/organizer/events/EventWorkspaceHeader";
import { useEvent } from "@/hooks/useEvents";
import { useAuth } from "@/hooks/useAuth";
import { hasOrganizerPermission } from "@/lib/permissions";
import { api, ApiError } from "@/lib/apiClient";
import { formatDateTime, formatShortDate } from "@/lib/dateFormat";

type FeedbackOverview = {
  enabled: boolean;
  /** Whether the average shows on the public event page and in event lists. */
  ratingPublic: boolean;
  /** How many answers the public average waits for. */
  publicRatingMin: number;
  requestAt: string | null;
  requestSent: { at: string; recipients: number } | null;
  /** The one follow-up to people who have not answered, three days after the request. */
  reminderAt: string | null;
  reminderSent: { at: string; recipients: number } | null;
  summary: { count: number; average: number | null; distribution: [number, number, number, number, number] };
  responses: Array<{
    id: string; rating: number; comment: string | null; featured: boolean; name: string | null; createdAt: string; updatedAt: string;
    /** The organizer's public reply, shown under the comment while it is on the event page. */
    reply: string | null;
    /** Taken down by the platform team after a report. */
    removed: boolean;
    /** Reports waiting for the platform team. */
    openReports: number;
  }>;
  /** How many comments can show under "What people said" on the event page. */
  featuredMax: number;
  replyMax: number;
  /** How the rating changed: by day, by ticket type and across the dates of a repeating event. */
  trend: FeedbackTrend;
};
type FeedbackTrend = {
  overTime: Array<{ day: string; count: number; average: number }>;
  byTicketType: Array<{ id: string; name: string; count: number; average: number }>;
  /** Answers from people with no ticket for this event. */
  noTicket: number;
  seriesDates: Array<{ eventId: string; title: string; startDate: string | null; count: number; average: number | null; current: boolean }>;
};
type FeedbackRow = FeedbackOverview["responses"][number];

const BASE = "/api/organizer/event-feedback";

async function downloadFeedback(eventId: string) {
  const blob = await api.download(`${BASE}/export.csv?eventId=${eventId}`);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "event-feedback.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const PRIMARY = "hsl(var(--primary))";
const MUTED = "hsl(var(--muted-foreground))";
const dayLabel = (day: string | number) => new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const answersLabel = (count: number) => `${count} ${count === 1 ? "answer" : "answers"}`;

/** One labelled row: the label and "4.5 · 12" on a line, a bar out of 5 under it. Bars use the ratings-spread style. */
function AverageRow({ label, average, count, current }: { label: ReactNode; average: number | null; count: number; current?: boolean }) {
  return (
    <li className="space-y-1 text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate">{label}</span>
        {average === null ? (
          <span className="shrink-0 text-xs text-muted-foreground">No answers yet</span>
        ) : (
          <>
            <span className="sr-only">{`${average.toFixed(1)} out of 5 from ${answersLabel(count)}`}</span>
            <span className="shrink-0 tabular-nums" aria-hidden="true"><span className="font-medium">{average.toFixed(1)}</span> <span className="text-muted-foreground">· {count}</span></span>
          </>
        )}
      </div>
      {average !== null && (
        <span className="block h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          <span className={current ? "block h-full rounded-full bg-primary" : "block h-full rounded-full bg-primary/60"} style={{ width: `${(average / 5) * 100}%` }} />
        </span>
      )}
    </li>
  );
}

/** How the rating changed: by the day answers came in, by ticket type, and for each date of a repeating event. */
function FeedbackTrendCard({ trend }: { trend: FeedbackTrend }) {
  const showDays = trend.overTime.length >= 2;
  const showTypes = trend.byTicketType.length >= 2;
  const showDates = trend.seriesDates.length >= 2;
  if (!showDays && !showTypes && !showDates) return null;
  return (
    <Card data-testid="feedback-trend">
      <CardHeader>
        <CardTitle className="text-lg">How it changed</CardTitle>
        <CardDescription>Average out of 5, then how many answered.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {showDays && (
          <section aria-labelledby="trend-days-heading" className="space-y-2">
            <h4 id="trend-days-heading" className="text-sm font-medium">By the day answers came in</h4>
            <div aria-hidden="true">
              <ResponsiveContainer width="100%" height={160}>
                <LineChart data={trend.overTime} margin={{ left: -24, right: 8, top: 8 }}>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeOpacity={0.6} />
                  <XAxis dataKey="day" tick={{ fontSize: 11 }} stroke={MUTED} axisLine={false} tickLine={false} tickFormatter={dayLabel} minTickGap={24} interval="preserveStartEnd" />
                  <YAxis domain={[1, 5]} ticks={[1, 2, 3, 4, 5]} tick={{ fontSize: 11 }} stroke={MUTED} axisLine={false} tickLine={false} width={40} />
                  <Tooltip
                    contentStyle={{ borderRadius: 8, border: "1px solid hsl(var(--border))", fontSize: 12, background: "hsl(var(--popover))", color: "hsl(var(--popover-foreground))" }}
                    labelFormatter={dayLabel}
                    formatter={(value, _name, item) => [`${Number(value).toFixed(1)} out of 5 · ${answersLabel((item.payload as { count: number }).count)}`, "Average"]}
                  />
                  <Line isAnimationActive={false} type="monotone" dataKey="average" stroke={PRIMARY} strokeWidth={2} dot={{ r: 4, fill: PRIMARY, stroke: "hsl(var(--card))", strokeWidth: 2 }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <table className="sr-only">
              <caption>Average rating by the day answers came in</caption>
              <thead><tr><th scope="col">Day</th><th scope="col">Average out of 5</th><th scope="col">Answers</th></tr></thead>
              <tbody>{trend.overTime.map((point) => <tr key={point.day}><td>{dayLabel(point.day)}</td><td>{point.average.toFixed(1)}</td><td>{point.count}</td></tr>)}</tbody>
            </table>
          </section>
        )}
        {showTypes && (
          <section aria-labelledby="trend-types-heading" className="space-y-2">
            <h4 id="trend-types-heading" className="text-sm font-medium">By ticket type</h4>
            <ul className="space-y-3">
              {trend.byTicketType.map((type) => <AverageRow key={type.id} label={<span title={type.name}>{type.name}</span>} average={type.average} count={type.count} current />)}
            </ul>
            {trend.noTicket > 0 && <p className="text-xs text-muted-foreground">{trend.noTicket === 1 ? "1 answer is" : `${trend.noTicket} answers are`} from people without a ticket, such as exhibitor staff.</p>}
          </section>
        )}
        {showDates && (
          <section aria-labelledby="trend-dates-heading" className="space-y-2">
            <h4 id="trend-dates-heading" className="text-sm font-medium">Each date of this event</h4>
            <ul className="space-y-3">
              {trend.seriesDates.map((date) => {
                const when = date.startDate ? formatShortDate(date.startDate) : date.title;
                return (
                  <AverageRow
                    key={date.eventId}
                    current={date.current}
                    average={date.average}
                    count={date.count}
                    label={date.current
                      ? <span className="font-medium">{when} <span className="font-normal text-muted-foreground">(this date)</span></span>
                      : <Link to={`/organizer/events/${date.eventId}/feedback`} className="text-primary hover:underline">{when}<span className="sr-only"> feedback</span></Link>}
                  />
                );
              })}
            </ul>
          </section>
        )}
      </CardContent>
    </Card>
  );
}

function Stars({ value, label }: { value: number; label: string }) {
  return (
    <span className="inline-flex" role="img" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={n <= Math.round(value) ? "h-4 w-4 fill-warning text-warning" : "h-4 w-4 text-muted-foreground"} aria-hidden="true" />)}
    </span>
  );
}

/** The organizer's public reply under one comment: shown as text, or edited in place. */
function ReplyEditor({ row, replyMax, saving, onSave }: { row: FeedbackRow; replyMax: number; saving: boolean; onSave: (reply: string | null, done: () => void) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.reply ?? "");
  const fieldId = `feedback-reply-${row.id}`;
  // After the editor closes (saved, removed or cancelled), focus goes back to the button that opened it.
  const openButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!editing && returnFocus.current) {
      returnFocus.current = false;
      openButton.current?.focus();
    }
  }, [editing, row.reply]);
  const close = () => { returnFocus.current = true; setEditing(false); };
  if (!editing) {
    return (
      <div className="mt-2 space-y-2">
        {row.reply && (
          <div className="rounded-lg bg-muted/50 p-3 text-sm">
            <p className="font-medium">Your reply</p>
            <p className="mt-1 whitespace-pre-line break-words text-muted-foreground">{row.reply}</p>
          </div>
        )}
        <Button ref={openButton} type="button" size="sm" variant="outline" disabled={saving} onClick={() => { setText(row.reply ?? ""); setEditing(true); }}>
          {row.reply ? "Edit reply" : "Reply"}
        </Button>
      </div>
    );
  }
  return (
    <div className="mt-2 space-y-2">
      <Label htmlFor={fieldId}>Your reply</Label>
      <Textarea id={fieldId} rows={3} maxLength={replyMax} value={text} onChange={(event) => setText(event.target.value)} autoFocus />
      <p className="text-xs text-muted-foreground">Visitors see it under the comment while the comment is on the event page. {text.length}/{replyMax}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={saving || !text.trim() || text.trim() === (row.reply ?? "")} onClick={() => onSave(text.trim(), close)}>
          {saving ? "Saving..." : "Save reply"}
        </Button>
        {row.reply && <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => onSave(null, close)}>Remove reply</Button>}
        <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={close}>Cancel</Button>
      </div>
    </div>
  );
}

/** What attendees said after the event: the average, how the stars spread, each comment, and the on/off switch. */
export default function UniversalEventFeedback() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const canChange = hasOrganizerPermission(user?.roles, "event:update");
  const { data: event, isLoading, isError, refetch } = useEvent(id);
  const queryClient = useQueryClient();
  const feedback = useQuery({
    queryKey: ["event-feedback", id],
    queryFn: () => api.get<FeedbackOverview>(`${BASE}?eventId=${id}`),
    enabled: Boolean(id),
    retry: false,
  });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.put<{ enabled: boolean }>(`${BASE}/settings`, { eventId: id, enabled }),
    onSuccess: ({ enabled }) => {
      queryClient.setQueryData<FeedbackOverview>(["event-feedback", id], (current) => (current ? { ...current, enabled } : current));
      toast.success(enabled ? "Attendees will be asked for feedback" : "Attendees won't be asked for feedback");
    },
    onError: (error) => toast.error("Could not change the setting", { description: error instanceof ApiError ? error.message : undefined }),
  });
  const feature = useMutation({
    mutationFn: ({ feedbackId, featured }: { feedbackId: string; featured: boolean }) => api.put<{ featured: boolean }>(`${BASE}/responses/${feedbackId}/featured`, { featured }),
    onSuccess: ({ featured }, { feedbackId }) => {
      queryClient.setQueryData<FeedbackOverview>(["event-feedback", id], (current) => (current ? { ...current, responses: current.responses.map((row) => (row.id === feedbackId ? { ...row, featured } : row)) } : current));
      toast.success(featured ? "The comment will show on the event page" : "The comment is no longer shown");
    },
    onError: (error) => toast.error("Could not change what's shown on the event page", { description: error instanceof ApiError ? error.message : undefined }),
  });
  const saveReply = useMutation({
    mutationFn: ({ feedbackId, reply }: { feedbackId: string; reply: string | null; done: () => void }) => api.put<{ reply: string | null }>(`${BASE}/responses/${feedbackId}/reply`, { reply }),
    onSuccess: ({ reply }, { feedbackId, done }) => {
      queryClient.setQueryData<FeedbackOverview>(["event-feedback", id], (current) => (current ? { ...current, responses: current.responses.map((row) => (row.id === feedbackId ? { ...row, reply } : row)) } : current));
      toast.success(reply ? "Reply saved" : "Reply removed");
      done();
    },
    onError: (error) => toast.error("Could not save the reply", { description: error instanceof ApiError ? error.message : undefined }),
  });
  const showRating = useMutation({
    mutationFn: (ratingPublic: boolean) => api.put<{ ratingPublic: boolean }>(`${BASE}/settings`, { eventId: id, ratingPublic }),
    onSuccess: ({ ratingPublic }) => {
      queryClient.setQueryData<FeedbackOverview>(["event-feedback", id], (current) => (current ? { ...current, ratingPublic } : current));
      toast.success(ratingPublic ? "The rating will show on the event page" : "The rating is no longer shown");
    },
    onError: (error) => toast.error("Could not change the setting", { description: error instanceof ApiError ? error.message : undefined }),
  });

  if (isLoading) return <LoadingState label="Loading event..." />;
  if (isError || !event) return <ErrorState title="Event not found" description="This event could not be loaded." onRetry={() => refetch()} />;

  const data = feedback.data;
  const summary = data?.summary;
  const max = Math.max(1, ...(summary?.distribution ?? [0]));
  const featuredCount = data?.responses.filter((row) => row.featured).length ?? 0;
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
  const reminderLine = !data?.requestSent ? ""
    : data.reminderSent ? ` Reminder sent ${formatDateTime(data.reminderSent.at)} to ${people(data.reminderSent.recipients)} who hadn't answered.`
      : data.enabled && data.reminderAt ? ` On ${formatDateTime(data.reminderAt)}, one reminder goes to people who haven't answered.`
        : "";
  const requestLine = !data ? null
    : data.requestSent ? `Sent ${formatDateTime(data.requestSent.at)} to ${people(data.requestSent.recipients)} who came.${reminderLine}`
      : !data.enabled ? "Attendees won't be asked."
        : data.requestAt ? `We'll ask everyone who came on ${formatDateTime(data.requestAt)}, the morning after the event, and remind those who haven't answered three days later.`
          : "We'll ask everyone who came the morning after the event, and remind those who haven't answered three days later.";
  const ratingLine = !data || !summary ? null
    : !data.ratingPublic ? `Not shown to visitors. When on, they see the average and how many people rated, once ${data.publicRatingMin} have answered.`
      : summary.count >= data.publicRatingMin ? `Shown on the event page and in event lists: ${summary.average?.toFixed(1)} from ${summary.count} ratings.`
        : `Shown once ${data.publicRatingMin} people have rated (${summary.count} so far).`;

  return (
    <div className="space-y-6">
      <EventPageHeader
        event={event}
        section="Feedback"
        actions={summary && summary.count > 0 ? (
          <Button variant="outline" onClick={() => downloadFeedback(event.id).catch(() => toast.error("Could not download the feedback"))}>
            <Download className="mr-2 h-4 w-4" aria-hidden="true" />Download CSV
          </Button>
        ) : undefined}
      />
      <UniversalEventWorkspaceNav eventId={event.id} />

      {feedback.isLoading ? <LoadingState label="Loading feedback..." />
        : feedback.isError || !data || !summary ? <ErrorState title="Couldn't load feedback" onRetry={() => feedback.refetch()} />
        : (
          <>
            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
                <div>
                  <p className="font-medium">Ask attendees how it went</p>
                  <p className="text-sm text-muted-foreground">{requestLine}</p>
                </div>
                {canChange && !data.requestSent && (
                  <div className="flex items-center gap-2">
                    <Switch id="feedback-enabled" checked={data.enabled} disabled={toggle.isPending} onCheckedChange={(checked) => toggle.mutate(checked)} aria-label="Ask attendees for feedback" />
                    <Label htmlFor="feedback-enabled" className="text-sm">{data.enabled ? "On" : "Off"}</Label>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
                <div>
                  <p className="font-medium">Show the rating on the event page</p>
                  <p className="text-sm text-muted-foreground">{ratingLine}</p>
                </div>
                {canChange && (
                  <div className="flex items-center gap-2">
                    <Switch id="rating-public" checked={data.ratingPublic} disabled={showRating.isPending} onCheckedChange={(checked) => showRating.mutate(checked)} aria-label="Show the rating on the event page" />
                    <Label htmlFor="rating-public" className="text-sm">{data.ratingPublic ? "On" : "Off"}</Label>
                  </div>
                )}
              </CardContent>
            </Card>

            {summary.count === 0 ? (
              <EmptyState icon={MessageSquare} title="No feedback yet" description="Answers appear here as attendees reply to the email we send the morning after the event." />
            ) : (
              <div className="grid items-start gap-6 lg:grid-cols-3">
                <div className="space-y-6">
                <Card>
                  <CardHeader><CardTitle className="text-lg">Average rating</CardTitle></CardHeader>
                  <CardContent className="space-y-4">
                    <div className="flex items-baseline gap-2">
                      <span className="font-display text-4xl font-semibold">{summary.average?.toFixed(1)}</span>
                      <span className="text-muted-foreground">out of 5</span>
                    </div>
                    <Stars value={summary.average ?? 0} label={`${summary.average?.toFixed(1)} out of 5 stars`} />
                    <p className="text-sm text-muted-foreground">{summary.count} {summary.count === 1 ? "answer" : "answers"}</p>
                    <ul className="space-y-2" aria-label="How the ratings spread">
                      {[5, 4, 3, 2, 1].map((stars) => {
                        const count = summary.distribution[stars - 1];
                        return (
                          <li key={stars} className="flex items-center gap-3 text-sm">
                            <span className="w-14 shrink-0 text-muted-foreground">{stars} star{stars === 1 ? "" : "s"}</span>
                            <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                              <span className="block h-full rounded-full bg-primary" style={{ width: `${(count / max) * 100}%` }} />
                            </span>
                            <span className="w-8 text-right tabular-nums">{count}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </CardContent>
                </Card>
                <FeedbackTrendCard trend={data.trend} />
                </div>
                <Card className="lg:col-span-2">
                  <CardHeader>
                    <CardTitle className="text-lg">Answers</CardTitle>
                    <CardDescription>
                      {canChange
                        ? `Pick up to ${data.featuredMax} comments to show under "What people said" on the event page, with the person's first name and last initial.${featuredCount > 0 ? ` ${featuredCount} of ${data.featuredMax} picked.` : ""}`
                        : `Up to ${data.featuredMax} comments can show under "What people said" on the event page; ${featuredCount === 0 ? "none are" : featuredCount === 1 ? "1 is" : `${featuredCount} are`} shown.`}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ul className="divide-y">
                      {data.responses.map((row) => (
                        <li key={row.id} className="space-y-1 py-3 first:pt-0">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <Stars value={row.rating} label={`${row.rating} out of 5 stars`} />
                            <span className="text-sm font-medium">{row.name || "Attendee"}</span>
                            <span className="text-xs text-muted-foreground">{formatShortDate(row.updatedAt)}</span>
                          </div>
                          {row.comment ? <p className="whitespace-pre-line text-sm">{row.comment}</p> : <p className="text-sm text-muted-foreground">No comment</p>}
                          {row.removed && (
                            <p className="flex items-center gap-1.5 text-xs text-destructive-ink"><Flag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Taken down by our team after a report. It can't be shown on the event page.</p>
                          )}
                          {!row.removed && row.openReports > 0 && (
                            <p className="flex items-center gap-1.5 text-xs text-warning-ink"><Flag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />Reported by {row.openReports === 1 ? "a visitor" : `${row.openReports} visitors`}. Our team is looking at it.</p>
                          )}
                          {canChange && row.comment && !row.removed && (
                            <Button
                              type="button"
                              size="sm"
                              variant={row.featured ? "secondary" : "outline"}
                              className="mt-2 gap-1.5"
                              aria-pressed={row.featured}
                              disabled={feature.isPending || (!row.featured && featuredCount >= data.featuredMax)}
                              onClick={() => feature.mutate({ feedbackId: row.id, featured: !row.featured })}
                            >
                              {row.featured ? <><Check className="h-4 w-4" aria-hidden="true" />Shown on event page</> : featuredCount >= data.featuredMax ? `${featuredCount} shown already` : "Show on event page"}
                            </Button>
                          )}
                          {canChange && row.comment && !row.removed && (
                            <ReplyEditor
                              row={row}
                              replyMax={data.replyMax}
                              saving={saveReply.isPending && saveReply.variables?.feedbackId === row.id}
                              onSave={(reply, done) => saveReply.mutate({ feedbackId: row.id, reply, done })}
                            />
                          )}
                          {!canChange && row.featured && <p className="text-xs text-muted-foreground">Shown on event page</p>}
                          {!canChange && row.reply && !row.removed && (
                            <div className="mt-2 rounded-lg bg-muted/50 p-3 text-sm">
                              <p className="font-medium">Organizer's reply</p>
                              <p className="mt-1 whitespace-pre-line break-words text-muted-foreground">{row.reply}</p>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                    {summary.count > data.responses.length && <p className="pt-3 text-xs text-muted-foreground">Showing the latest {data.responses.length}. Download the CSV for all {summary.count}.</p>}
                  </CardContent>
                </Card>
              </div>
            )}
          </>
        )}
    </div>
  );
}
