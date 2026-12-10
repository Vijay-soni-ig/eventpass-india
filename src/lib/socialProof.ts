/** "12 saved" for an event card. Hidden below 3 so a nearly empty count never reads as a bad sign. */
export const SAVED_COUNT_MIN = 3;

export function savedCountLabel(count: number | null | undefined): string | null {
  if (!count || count < SAVED_COUNT_MIN) return null;
  if (count >= 1000) return `${(Math.floor(count / 100) / 10).toString().replace(/\.0$/, "")}k saved`;
  return `${count} saved`;
}
