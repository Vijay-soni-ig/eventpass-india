import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, ApiError } from "@/lib/apiClient";
import { MAX_SERIES_DATES, cleanSeriesRows, followingDates, type SeriesInterval, type SeriesRow } from "@/lib/seriesDates";

interface RepeatResult {
  series: { id: string; name: string };
  exhibitions?: Array<{ id: string; name: string }>;
  events?: Array<{ id: string; title: string }>;
}

export type RepeatSource = { kind: "exhibition" | "event"; id: string };

/**
 * "Repeat" an exhibition or an event on more dates, optionally in other cities: a weekly class, a monthly meetup or
 * a tour. Each date becomes a draft copy, all grouped as one series, so the public page links the dates.
 */
export function RepeatDialog({ source, name, startDate, open, onOpenChange }: {
  source: RepeatSource;
  name: string;
  /** The source's own first day (YYYY-MM-DD), used to suggest the next dates. */
  startDate: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [rows, setRows] = useState<SeriesRow[]>([{ startDate: "", city: "" }]);
  const [interval, setInterval] = useState<SeriesInterval>("weekly");
  const [count, setCount] = useState("4");
  const [error, setError] = useState("");

  const repeat = useMutation({
    mutationFn: () =>
      api.post<RepeatResult>("/api/organizer/event-series/repeat", {
        ...(source.kind === "exhibition" ? { exhibitionId: source.id } : { eventId: source.id }),
        occurrences: cleanSeriesRows(rows),
      }),
    onSuccess: (result) => {
      const firstLink = result.exhibitions?.length
        ? `/organizer/exhibitions/${result.exhibitions[0].id}/details`
        : result.events?.length ? `/organizer/events/${result.events[0].id}` : null;
      const made = result.exhibitions?.length ?? result.events?.length ?? 0;
      toast.success(`${made} draft ${made === 1 ? "copy" : "copies"} created`, {
        ...(firstLink ? { action: { label: "Open first", onClick: () => navigate(firstLink) } } : {}),
      });
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: [source.kind === "exhibition" ? "exhibitions" : "events"] });
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Couldn't create the copies. Please try again."),
  });

  const setRow = (index: number, patch: Partial<SeriesRow>) => setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const fill = () => {
    const first = startDate ?? "";
    const dates = followingDates(first, interval, Number(count));
    if (!dates.length) return setError(`Set a start date on this ${source.kind} first, or add the dates yourself.`);
    setError("");
    setRows(dates.map((date) => ({ startDate: date, city: "" })));
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { onOpenChange(next); if (next) { setRows([{ startDate: "", city: "" }]); setError(""); } }}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Repeat “{name}”</DialogTitle>
          <DialogDescription>
            {source.kind === "exhibition"
              ? "Each date becomes a draft copy with the same tickets, stalls and page content."
              : "Each date becomes a draft copy with the same tickets and page content. Ticket sales open and close the same number of days before each date."}{" "}
            Add a city to a date for a tour. The copies are linked, so each event page shows the other dates.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {startDate && (
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-3">
              <div className="space-y-1.5">
                <Label htmlFor="repeat-every">Repeat</Label>
                <Select value={interval} onValueChange={(value) => setInterval(value as SeriesInterval)}>
                  <SelectTrigger id="repeat-every" className="w-40"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekly">Every week</SelectItem>
                    <SelectItem value="fortnightly">Every 2 weeks</SelectItem>
                    <SelectItem value="monthly">Every month</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="repeat-count">Times</Label>
                <Input id="repeat-count" type="number" min={1} max={MAX_SERIES_DATES} className="w-20" value={count} onChange={(e) => setCount(e.target.value)} />
              </div>
              <Button type="button" variant="outline" onClick={fill}>Fill dates</Button>
            </div>
          )}

          <ul className="space-y-2">
            {rows.map((row, index) => (
              <li key={index} className="flex items-end gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`repeat-date-${index}`} className={index === 0 ? undefined : "sr-only"}>Start date</Label>
                  <Input id={`repeat-date-${index}`} type="date" value={row.startDate} onChange={(e) => setRow(index, { startDate: e.target.value })} />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Label htmlFor={`repeat-city-${index}`} className={index === 0 ? undefined : "sr-only"}>City <span className="text-muted-foreground">(optional)</span></Label>
                  <Input id={`repeat-city-${index}`} value={row.city} maxLength={120} placeholder={`Same as this ${source.kind}`} onChange={(e) => setRow(index, { city: e.target.value })} />
                </div>
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove date ${index + 1}`} disabled={rows.length === 1} onClick={() => setRows((current) => current.filter((_, i) => i !== index))}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
          <Button type="button" variant="outline" size="sm" disabled={rows.length >= MAX_SERIES_DATES} onClick={() => setRows((current) => [...current, { startDate: "", city: "" }])}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add a date
          </Button>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={repeat.isPending}>Cancel</Button>
          <Button
            type="button"
            disabled={repeat.isPending}
            onClick={() => {
              if (!cleanSeriesRows(rows).length) return setError("Add at least one date.");
              setError("");
              repeat.mutate();
            }}
          >
            {repeat.isPending ? "Creating…" : "Create copies"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
