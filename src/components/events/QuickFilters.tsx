import type { ReactNode } from "react";
import { QUICK_FILTER_ROW, quickFilterChip } from "@/lib/quickFilterChip";
import { activePreset, toggleDatePreset, type DatePreset } from "@/lib/eventDateFilters";

// The date choices people reach for most, plus "Free" and "Rated 4+". The full set and a custom range stay in the date menu.
export const QUICK_DATES: Array<{ key: DatePreset; label: string }> = [
  { key: "today", label: "Today" },
  { key: "weekend", label: "This weekend" },
  { key: "week", label: "Next 7 days" },
];

interface QuickFiltersProps {
  /** Sits after the date chips: the button for any other dates. */
  children?: ReactNode;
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
export function QuickFilters({ dateFrom, dateTo, free, rated, onDates, onFree, onRated, children }: QuickFiltersProps) {
  const current = activePreset(dateFrom, dateTo);
  const chip = quickFilterChip;
  return (
    <div className={QUICK_FILTER_ROW} role="group" aria-label="Quick filters">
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
      {children}
      <button type="button" aria-pressed={free} className={chip(free)} onClick={() => onFree(!free)}>
        Free
      </button>
      <button type="button" aria-pressed={rated} className={chip(rated)} onClick={() => onRated(!rated)}>
        Rated 4+
      </button>
    </div>
  );
}
