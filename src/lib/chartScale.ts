/** Round numbers for the side of a chart, from 0 up to at least the largest value. Whole numbers only, as charts count things or rupees. */
export function scaleTicks(max: number, wanted = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / wanted;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? rough);
  const ticks = [0];
  while (ticks[ticks.length - 1] < max) ticks.push(Math.round((ticks.length * step) * 100) / 100);
  return ticks;
}

/** Which labels along the bottom to show so that they do not touch: the first, and then every nth. */
export function labelEvery(count: number, width: number, labelWidth: number): number {
  const fits = Math.max(1, Math.floor(width / labelWidth));
  return Math.max(1, Math.ceil(count / fits));
}

/** One row per day for lists that each leave out the days with nothing. A day missing from a list counts as 0 there. */
export function joinDays(...lists: Array<Array<{ date: string; count: number }>>): { days: string[]; counts: number[][] } {
  const days = [...new Set(lists.flatMap((list) => list.map((row) => row.date)))].sort();
  return { days, counts: lists.map((list) => { const byDay = new Map(list.map((row) => [row.date, row.count])); return days.map((day) => byDay.get(day) ?? 0); }) };
}
