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

/** "4.6" and "128 ratings" for an event's public rating, plus the sentence a screen reader hears. Null when there is none. */
export function ratingLabel(rating: { average: number; count: number } | null | undefined): { average: string; count: string; spoken: string } | null {
  if (!rating || rating.count < 1) return null;
  const average = rating.average.toFixed(1);
  const count = `${rating.count.toLocaleString("en-IN")} rating${rating.count === 1 ? "" : "s"}`;
  return { average, count, spoken: `Rated ${average} out of 5 by ${rating.count.toLocaleString("en-IN")} ${rating.count === 1 ? "person" : "people"} who went` };
}

/** "4.5" and "340 ratings across 3 events" for an organizer's profile, plus the spoken sentence. Null when there is none. */
export function organizerRatingLabel(rating: { average: number; count: number; events: number } | null | undefined): { average: string; detail: string; spoken: string } | null {
  const base = ratingLabel(rating);
  if (!base || !rating) return null;
  const events = rating.events > 1 ? ` across ${rating.events} events` : "";
  return {
    average: base.average,
    detail: `${base.count}${events}`,
    spoken: `Rated ${base.average} out of 5 by ${rating.count.toLocaleString("en-IN")} ${rating.count === 1 ? "person" : "people"} who went${rating.events > 1 ? ` to ${rating.events} events` : ""}`,
  };
}

/** "4.6" and "organizer rating" for a card whose event is not rated itself, plus the spoken sentence. Null when there is none. */
export function organizerCardRatingLabel(rating: { average: number; count: number; events: number } | null | undefined): { average: string; detail: string; spoken: string } | null {
  const base = ratingLabel(rating);
  if (!base || !rating) return null;
  return {
    average: base.average,
    detail: "organizer rating",
    spoken: `The organizer is rated ${base.average} out of 5 by ${rating.count.toLocaleString("en-IN")} ${rating.count === 1 ? "person" : "people"} who went to their events`,
  };
}
