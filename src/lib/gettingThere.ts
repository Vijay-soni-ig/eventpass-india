import type { VenuePublicEntrance, VenuePublicParking } from "@/types/event";

/** One row under "Getting there": a heading and the lines under it (each with an optional note in smaller text). */
export interface GettingThereRow {
  key: "transit" | "parking" | "entrances";
  label: string;
  lines: Array<{ text: string; note?: string | null }>;
}

const PARKING_TYPE: Record<VenuePublicParking["type"], string | null> = {
  surface: "Open-air",
  covered: "Covered",
  basement: "Basement",
  multilevel: "Multi-level",
  valet: "Valet",
  other: null,
};

const ENTRANCE_TYPE: Record<VenuePublicEntrance["type"], string | null> = { main: "Main entrance", secondary: null, other: null };

const plural = (count: number, word: string) => `${count.toLocaleString("en-IN")} ${word}${count === 1 ? "" : "s"}`;

/** "P1 · Multi-level · 400 spaces (12 accessible, 8 EV charging)". */
export function parkingLine(area: VenuePublicParking): string {
  const extras = [
    area.accessibleSpaces > 0 ? `${area.accessibleSpaces.toLocaleString("en-IN")} accessible` : null,
    area.evChargingSpaces > 0 ? `${area.evChargingSpaces.toLocaleString("en-IN")} EV charging` : null,
  ].filter(Boolean);
  const spaces = area.totalSpaces > 0 ? `${plural(area.totalSpaces, "space")}${extras.length ? ` (${extras.join(", ")})` : ""}` : extras.join(", ") || null;
  return [area.name, PARKING_TYPE[area.type], spaces].filter(Boolean).join(" · ");
}

/** "Gate 1 · Main entrance · Step-free". */
export function entranceLine(entrance: VenuePublicEntrance): string {
  return [entrance.name, ENTRANCE_TYPE[entrance.type], entrance.isAccessible ? "Step-free" : null].filter(Boolean).join(" · ");
}

/**
 * What the event page lists under "Getting there": the organizer's own words first
 * (public transport, parking), then the venue's parking areas and public entrances.
 * Rows with nothing to say are left out.
 */
export function gettingThereRows(input: {
  transitInfo?: string | null;
  parkingInfo?: string | null;
  parkingAreas?: VenuePublicParking[];
  entrances?: VenuePublicEntrance[];
}): GettingThereRow[] {
  const transit = input.transitInfo?.trim();
  const parking = input.parkingInfo?.trim();
  const rows: GettingThereRow[] = [];
  if (transit) rows.push({ key: "transit", label: "Public transport", lines: [{ text: transit }] });
  const parkingLines = [
    ...(parking ? [{ text: parking }] : []),
    ...(input.parkingAreas ?? []).map((area) => ({ text: parkingLine(area), note: area.description })),
  ];
  if (parkingLines.length) rows.push({ key: "parking", label: "Parking", lines: parkingLines });
  const entranceLines = (input.entrances ?? []).map((entrance) => ({ text: entranceLine(entrance), note: entrance.description }));
  if (entranceLines.length) rows.push({ key: "entrances", label: "Entrances", lines: entranceLines });
  return rows;
}
