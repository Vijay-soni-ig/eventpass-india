import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { QUICK_DATES } from "@/components/events/QuickFilters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { quickFilterChip } from "@/lib/quickFilterChip";
import { cn } from "@/lib/utils";
import { DATE_PRESETS, activePreset, presetRange } from "@/lib/eventDateFilters";

interface DateFilterProps {
  dateFrom: string;
  dateTo: string;
  /** Sets both dates at once ("" clears one). */
  onChange: (range: { dateFrom: string; dateTo: string }) => void;
}

const short = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** One chip for any other dates: quick choices and a custom range, in a small popover. */
export function DateFilter({ dateFrom, dateTo, onChange }: DateFilterProps) {
  const [open, setOpen] = useState(false);
  const preset = activePreset(dateFrom, dateTo);
  const active = Boolean(dateFrom || dateTo);
  // Today, the weekend and the next 7 days have chips of their own beside this one.
  const own = active && !QUICK_DATES.some(({ key }) => key === preset);
  const label = !own
    ? "Pick dates"
    : preset
    ? (DATE_PRESETS.find((p) => p.key === preset)?.label ?? "Dates")
    : dateFrom && dateTo
      ? dateFrom === dateTo
        ? short(dateFrom)
        : `${short(dateFrom)} to ${short(dateTo)}`
      : dateFrom
        ? `From ${short(dateFrom)}`
        : dateTo
          ? `Until ${short(dateTo)}`
          : "Pick dates";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Filter by date: ${label}`} className={cn(quickFilterChip(own), "inline-flex items-center gap-2 whitespace-nowrap")}>
          <CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Quick dates">
          {DATE_PRESETS.map(({ key, label: presetLabel }) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={preset === key ? "secondary" : "outline"}
              aria-pressed={preset === key}
              onClick={() => {
                onChange(presetRange(key));
                setOpen(false);
              }}
            >
              {presetLabel}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="event-date-from" className="text-xs text-muted-foreground">
              From
            </Label>
            <Input id="event-date-from" aria-label="Events from date" type="date" value={dateFrom} onChange={(e) => onChange({ dateFrom: e.target.value, dateTo })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="event-date-to" className="text-xs text-muted-foreground">
              To
            </Label>
            <Input id="event-date-to" aria-label="Events to date" type="date" min={dateFrom || undefined} value={dateTo} onChange={(e) => onChange({ dateFrom, dateTo: e.target.value })} />
          </div>
        </div>
        {active && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full"
            onClick={() => {
              onChange({ dateFrom: "", dateTo: "" });
              setOpen(false);
            }}
          >
            Any date
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
