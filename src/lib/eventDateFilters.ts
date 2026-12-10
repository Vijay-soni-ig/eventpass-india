/** Quick date ranges for the events page ("Today", "This weekend"...), as plain YYYY-MM-DD dates in the visitor's own timezone. */

export type DatePreset = "today" | "weekend" | "week" | "month";

export const DATE_PRESETS: Array<{ key: DatePreset; label: string }> = [
  { key: "today", label: "Today" },
  { key: "weekend", label: "This weekend" },
  { key: "week", label: "Next 7 days" },
  { key: "month", label: "This month" },
];

/** A local date as YYYY-MM-DD. (toISOString would shift it to UTC and be a day off for much of the day in India.) */
export function localDateString(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  next.setDate(next.getDate() + days);
  return next;
}

/** The dates a preset covers, counting from `now`. */
export function presetRange(preset: DatePreset, now: Date = new Date()): { dateFrom: string; dateTo: string } {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (preset) {
    case "today":
      return { dateFrom: localDateString(today), dateTo: localDateString(today) };
    case "weekend": {
      const day = today.getDay(); // 0 Sunday ... 6 Saturday
      // On Saturday or Sunday the weekend has already started, so it begins today.
      const start = day === 0 || day === 6 ? today : addDays(today, 6 - day);
      const end = day === 0 ? today : addDays(start, 1);
      return { dateFrom: localDateString(start), dateTo: localDateString(end) };
    }
    case "week":
      return { dateFrom: localDateString(today), dateTo: localDateString(addDays(today, 6)) };
    case "month": {
      const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0);
      return { dateFrom: localDateString(today), dateTo: localDateString(lastDay) };
    }
  }
}

/** Which preset (if any) the current dates exactly match, so its button can show as selected. */
export function activePreset(dateFrom: string, dateTo: string, now: Date = new Date()): DatePreset | null {
  if (!dateFrom || !dateTo) return null;
  return DATE_PRESETS.find(({ key }) => {
    const range = presetRange(key, now);
    return range.dateFrom === dateFrom && range.dateTo === dateTo;
  })?.key ?? null;
}

/** What a tap on a quick date chip does: pick that range, or clear it if it is already the chosen one. */
export function toggleDatePreset(preset: DatePreset, dateFrom: string, dateTo: string, now: Date = new Date()): { dateFrom: string; dateTo: string } {
  return activePreset(dateFrom, dateTo, now) === preset ? { dateFrom: "", dateTo: "" } : presetRange(preset, now);
}
