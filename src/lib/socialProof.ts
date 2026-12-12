/** "12 saved" for an event card. Hidden below 3 so a nearly empty count never reads as a bad sign. */
export const SAVED_COUNT_MIN = 3;

export function savedCountLabel(count: number | null | undefined): string | null {
  if (!count || count < SAVED_COUNT_MIN) return null;
  if (count >= 1000) return `${(Math.floor(count / 100) / 10).toString().replace(/\.0$/, "")}k saved`;
  return `${count} saved`;
}

/**
 * "290+ interested": exact below ten, then rounded down so the number never overstates and does not jitter with
 * every tap. Hidden below three on a card so a nearly empty count never reads as a bad sign.
 */
export const INTERESTED_COUNT_MIN = 3;

function roundedDown(count: number): string {
  if (count >= 1000) return `${(Math.floor(count / 100) / 10).toString().replace(/\.0$/, "")}k+`;
  if (count >= 10) return `${Math.floor(count / 10) * 10}+`;
  return String(count);
}

/** `min` is 3 on a card; the event page itself passes 1, since someone who just tapped should see their own count. */
export function interestedCountLabel(count: number | null | undefined, min = INTERESTED_COUNT_MIN): string | null {
  if (!count || count < min) return null;
  return `${roundedDown(count)} interested`;
}

/** "1.2k+ followers" for an organizer; a single follower reads as "1 follower". */
export function followerCountLabel(count: number | null | undefined): string | null {
  if (!count || count < 1) return null;
  if (count === 1) return "1 follower";
  return `${roundedDown(count)} followers`;
}
