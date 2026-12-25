import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Check, Pencil, Send, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { RepeatDialog } from "@/components/organizer/RepeatDialog";
import { api, ApiError } from "@/lib/apiClient";
import { formatEventRange } from "@/lib/eventKpis";

interface SeriesDate { id: string; title: string; status: string; startDate: string | null; endDate: string | null; city: string | null }
interface SeriesData { id: string; name: string; events: SeriesDate[] }

const STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", PUBLISHED: "Published", PAUSED: "Paused", CANCELLED: "Cancelled", COMPLETED: "Completed" };

/**
 * An event that is one of a run (a weekly workshop, a multi-city tour): every date in it, a rename, a way to
 * take a date out, "Repeat on more dates", and "Publish all drafts" once the copies are ready. Hidden for someone
 * who can neither see a series here nor create one.
 */
export function EventSeriesManager({ eventId, title, exhibition, startDate, canUpdate, canCreate }: {
  eventId: string;
  title: string;
  exhibition: { id: string } | null;
  startDate: string | null;
  canUpdate: boolean;
  canCreate: boolean;
}) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [repeating, setRepeating] = useState(false);
  const queryKey = ["organizer-event-series", eventId];
  const { data } = useQuery({
    queryKey,
    queryFn: async () => (await api.get<{ series: SeriesData | null }>(`/api/organizer/event-series/for-event/${encodeURIComponent(eventId)}`)).series,
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });

  const rename = useMutation({
    mutationFn: (next: string) => api.patch(`/api/organizer/event-series/${data?.id}`, { name: next }),
    onSuccess: () => { setEditing(false); toast.success("Series renamed"); void refresh(); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't rename the series"),
  });
  const remove = useMutation({
    mutationFn: (dateEventId: string) => api.delete(`/api/organizer/event-series/${data?.id}/events/${encodeURIComponent(dateEventId)}`),
    onSuccess: () => { toast.success("Date removed from the series"); void refresh(); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Couldn't remove the date"),
  });

  // Each draft goes through the normal publish checks; the ones not ready yet stay drafts and are named.
  const publishDrafts = useMutation({
    mutationFn: async (drafts: SeriesDate[]) => {
      const failed: string[] = [];
      for (const draft of drafts) {
        try {
          await api.post(`/api/events/${encodeURIComponent(draft.id)}/publish`);
        } catch (error) {
          failed.push(`${formatEventRange(draft.startDate, draft.endDate)}: ${error instanceof ApiError ? error.message : "couldn't publish"}`);
        }
      }
      return { published: drafts.length - failed.length, failed };
    },
    onSuccess: ({ published, failed }) => {
      if (published > 0) toast.success(`${published} ${published === 1 ? "date" : "dates"} published`);
      if (failed.length > 0) toast.error(`${failed.length} still ${failed.length === 1 ? "needs" : "need"} work`, { description: failed.join(" · "), duration: 12_000 });
      void refresh();
      void queryClient.invalidateQueries({ queryKey: ["events"] });
    },
  });

  const series = data ?? null;
  const showRepeat = canCreate;
  // Exhibitions publish from their own screen, with the stall checks; this is for event dates only.
  const drafts = exhibition ? [] : (series?.events ?? []).filter((date) => date.status === "DRAFT");
  if (!series && !showRepeat) return null;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 space-y-0">
        {editing && series ? (
          <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); rename.mutate(name); }}>
            <Input aria-label="Series name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="max-w-sm" autoFocus />
            <Button type="submit" size="icon" aria-label="Save series name" disabled={rename.isPending || name.trim().length < 2}><Check className="h-4 w-4" /></Button>
            <Button type="button" size="icon" variant="ghost" aria-label="Cancel renaming" onClick={() => setEditing(false)}><X className="h-4 w-4" /></Button>
          </form>
        ) : (
          <CardTitle className="flex items-center gap-2">
            {series ? `Series: ${series.name}` : "Repeat this event"}
            {series && canUpdate && (
              <Button type="button" size="icon" variant="ghost" aria-label="Rename series" onClick={() => { setName(series.name); setEditing(true); }}><Pencil className="h-4 w-4" /></Button>
            )}
          </CardTitle>
        )}
        <div className="flex flex-wrap gap-2">
          {canUpdate && drafts.length > 0 && (
            <Button
              variant="outline"
              disabled={publishDrafts.isPending}
              onClick={async () => {
                const ok = await confirm({
                  title: `Publish ${drafts.length} draft ${drafts.length === 1 ? "date" : "dates"}?`,
                  description: "Each one goes live and opens ticket sales on its own schedule. Dates that aren't ready yet stay as drafts, and you'll see what each one still needs.",
                  confirmLabel: "Publish all",
                });
                if (ok) publishDrafts.mutate(drafts);
              }}
            >
              <Send className="mr-2 h-4 w-4" />{publishDrafts.isPending ? "Publishing…" : "Publish all drafts"}
            </Button>
          )}
          {showRepeat && (
            <Button variant="outline" onClick={() => setRepeating(true)}><CalendarPlus className="mr-2 h-4 w-4" />Repeat on more dates</Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {series ? (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {series.events.map((date) => {
              const here = date.id === eventId;
              return (
                <li key={date.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {here ? date.title : <Link to={`/organizer/events/${date.id}`} className="hover:underline">{date.title}</Link>}
                      {here && <span className="ml-2 text-xs font-normal text-muted-foreground">(this event)</span>}
                    </p>
                    <p className="text-sm text-muted-foreground">{formatEventRange(date.startDate, date.endDate)}{date.city ? ` · ${date.city}` : ""}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary">{STATUS_LABEL[date.status] ?? date.status}</Badge>
                    {canUpdate && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive"
                        disabled={remove.isPending}
                        aria-label={`Remove ${date.title} from the series`}
                        onClick={async () => {
                          const ok = await confirm({
                            title: "Remove this date from the series?",
                            description: "The event stays exactly as it is. It just stops being listed with the other dates on the public page. A series with one date left is dissolved.",
                            confirmLabel: "Remove from series",
                            destructive: true,
                          });
                          if (ok) remove.mutate(date.id);
                        }}
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Run it again on other dates or in other cities. Each date becomes its own draft, and visitors see the dates together once they are published.</p>
        )}
      </CardContent>
      {repeating && (
        <RepeatDialog
          source={exhibition ? { kind: "exhibition", id: exhibition.id } : { kind: "event", id: eventId }}
          name={title}
          startDate={startDate ? startDate.slice(0, 10) : null}
          open
          onOpenChange={(open) => { if (!open) { setRepeating(false); void refresh(); } }}
        />
      )}
    </Card>
  );
}
