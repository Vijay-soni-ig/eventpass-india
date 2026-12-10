/**
 * Picks the default cover photo for an event that has none of its own.
 * The files live in public/event-covers (see CREDITS.md there). The match is by
 * words in the category name first, then by event type, so a new category still
 * gets a sensible photo.
 */
export type EventCoverPhoto = "exhibition" | "conference" | "workshop" | "fashion" | "food" | "technology" | "education" | "general";

const CATEGORY_WORDS: Array<[EventCoverPhoto, RegExp]> = [
  ["fashion", /fashion|apparel|textile|jewel|beauty/i],
  ["food", /food|beverage|restaurant|culinary|cafe|agri|farm|kitchen|lifestyle/i],
  ["technology", /tech|startup|software|digital|\bai\b|electronics|engineering|\bit\b/i],
  ["education", /educat|school|college|universit|career|student|training|learning/i],
  ["workshop", /workshop|seminar|class|bootcamp/i],
  ["conference", /confer|summit|health|medic|pharma|business|finance|law|congress|forum/i],
];

const TYPE_PHOTO: Record<string, EventCoverPhoto> = {
  EXHIBITION: "exhibition",
  TRADE_SHOW: "exhibition",
  FAIR: "exhibition",
  CONFERENCE: "conference",
  SEMINAR: "workshop",
  WORKSHOP: "workshop",
};

/** Some payloads carry the category as a name, others as { name }; accept both so a card never crashes on it. */
export type CategoryLike = string | { name?: string | null } | null | undefined;

function categoryName(category: CategoryLike): string {
  if (typeof category === "string") return category.trim();
  if (category && typeof category === "object" && typeof category.name === "string") return category.name.trim();
  return "";
}

export function pickEventCoverPhoto(category?: CategoryLike, type?: string | null): EventCoverPhoto {
  const name = categoryName(category);
  if (name) {
    for (const [photo, pattern] of CATEGORY_WORDS) if (pattern.test(name)) return photo;
  }
  return TYPE_PHOTO[(type ?? "").toUpperCase()] ?? "general";
}

export function eventCoverPhotoSources(photo: EventCoverPhoto): { src: string; srcSet: string } {
  return {
    src: `/event-covers/${photo}-960.webp`,
    srcSet: `/event-covers/${photo}-480.webp 480w, /event-covers/${photo}-960.webp 960w`,
  };
}
