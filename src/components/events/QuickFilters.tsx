import { cn } from "@/lib/utils";
import { activePreset, toggleDatePreset, type DatePreset } from "@/lib/eventDateFilters";

// The date choices people reach for most, plus "Free" and "Rated 4+". The full set and a custom range stay in the date menu.
const QUICK_DATES: Array<{ key: DatePreset; label: string }> = [
  { key: "today", label: "Today" },
  { key: "weekend", label: "This weekend" },
  { key: "week", label: "Next 7 days" },
];

interface QuickFiltersProps {
  dateFrom: string;
  dateTo: string;
  free: boolean;
  /** Rated 4 stars or more: a past event by its own rating, an upcoming one by its organizer's. */
  rated: boolean;
  onDates: (range: { dateFrom: string; dateTo: string }) => void;
  onFree: (free: boolean) => void;
  onRated: (rated: boolean) => void;
}

/** One row of one-tap filters under the search: a date choice, "Free" or "Rated 4+". Each shows as pressed and toggles off on a second tap. */
export function QuickFilters({ dateFrom, dateTo, free, rated, onDates, onFree, onRated }: QuickFiltersProps) {
  const current = activePreset(dateFrom, dateTo);
  const chip = (pressed: boolean) =>
    cn(
      "min-h-10 shrink-0 rounded-full border px-4 text-sm font-medium transition-colors duration-fast ease-standard focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
      pressed ? "border-primary bg-primary text-on-brand" : "border-border bg-card text-foreground hover:bg-muted",
    );
  return (
    <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Quick filters">
      {QUICK_DATES.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={current === key}
          className={chip(current === key)}
          onClick={() => onDates(toggleDatePreset(key, dateFrom, dateTo))}
        >
          {label}
        </button>
      ))}
      <button type="button" aria-pressed={free} className={chip(free)} onClick={() => onFree(!free)}>
        Free
      </button>
      <button type="button" aria-pressed={rated} className={chip(rated)} onClick={() => onRated(!rated)}>
        Rated 4+
      </button>
    </div>
  );
}
