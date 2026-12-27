import { randomUUID } from "crypto";
import { Prisma, type EventSeatLayout, type SavedHall } from "@prisma/client";
import { DEFAULT_LAYOUT, layoutView, type SeatLayoutView, type SeatPhoto } from "./eventSeats";

type Tx = Prisma.TransactionClient;

export const MAX_SAVED_HALLS = 50;

/** A price band of a saved hall: the ticket type its seats belonged to. */
export interface HallBand { name: string; price: number; seats: number; sections: string[] }

/** Band, section, row, number, position, x, y, accessible, off sale, limited view, and the place in this list of the wheelchair seat a companion seat belongs to. */
type SavedSeat = [number, string, string, string, number, number | null, number | null, boolean, boolean, boolean, number | null];

type SavedLayout = Omit<EventSeatLayout, "id" | "eventId" | "createdAt" | "updatedAt" | "planUrl" | "photos">;

const json = (value: unknown) => value as Prisma.InputJsonValue;

/** The hall of an event, ready to be saved; null when it has no seats. Seats of archived ticket types stay behind. */
export async function readHall(tx: Tx, eventId: string) {
  const [types, all, row] = await Promise.all([
    tx.eventTicketType.findMany({ where: { eventId, status: { not: "ARCHIVED" }, seats: { some: {} } }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }], select: { id: true, name: true, price: true } }),
    tx.eventSeat.findMany({ where: { eventId }, orderBy: [{ section: "asc" }, { row: "asc" }, { position: "asc" }, { id: "asc" }] }),
    tx.eventSeatLayout.findUnique({ where: { eventId } }),
  ]);
  const bandOf = new Map(types.map((type, index) => [type.id, index]));
  const kept = all.filter((seat) => bandOf.has(seat.eventTicketTypeId));
  if (kept.length === 0) return null;
  const placeOf = new Map(kept.map((seat, index) => [seat.id, index]));
  const seats = kept.map((seat): SavedSeat => [
    bandOf.get(seat.eventTicketTypeId)!, seat.section, seat.row, seat.number, seat.position, seat.x, seat.y, seat.accessible, seat.blocked, seat.limitedView,
    seat.companionOfSeatId ? placeOf.get(seat.companionOfSeatId) ?? null : null,
  ]);
  const bands = types.map((type, index): HallBand => {
    const own = seats.filter((seat) => seat[0] === index);
    return { name: type.name, price: Number(type.price), seats: own.length, sections: [...new Set(own.map((seat) => seat[1]))] };
  });
  let layout: Partial<SavedLayout> = {};
  let planUrl: string | null = null;
  let photos: unknown = [];
  if (row) {
    const { id: _id, eventId: _eventId, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = row;
    ({ planUrl, photos, ...layout } = rest);
  }
  return { seatCount: seats.length, bands: json(bands), seats: json(seats), layout: json(layout), planUrl, photos: json(photos) };
}

/** What the list of saved halls shows, without the seats themselves. */
export const HALL_LIST_FIELDS = { id: true, name: true, seatCount: true, bands: true, updatedAt: true } satisfies Prisma.SavedHallSelect;

/** The files a saved hall shows, to be looked at when it goes away. */
export const hallFiles = (hall: Pick<SavedHall, "planUrl" | "photos">) => ({ planUrl: hall.planUrl, photos: (hall.photos as unknown as SeatPhoto[]).map((photo) => photo.url) });

/** A saved hall as a map to look at. Each seat's ticket type is the number of its band. */
export function hallPreview(hall: SavedHall) {
  const seats = (hall.seats as unknown as SavedSeat[]).map(([band, section, row, number, position, x, y, accessible, blocked, limitedView, companionOf], index) => ({
    id: String(index), ticketTypeId: String(band), section, row, number, position, x, y, accessible, limitedView, companionOf: companionOf === null ? null : String(companionOf), state: blocked ? "blocked" : "available",
  }));
  const layout: SeatLayoutView = { ...DEFAULT_LAYOUT, ...layoutView({ ...DEFAULT_LAYOUT, ...(hall.layout as object), photos: hall.photos } as unknown as EventSeatLayout) };
  return { seats, layout };
}

/**
 * Puts a saved hall into an event that has no seats yet. `typeOf` says which ticket type each band is sold as; a band that is
 * not in it is left out, with its heights and photos. Answers the files the event showed before.
 */
export async function applyHall(tx: Tx, hall: SavedHall, eventId: string, typeOf: Map<number, string>) {
  const saved = hall.seats as unknown as SavedSeat[];
  const ids = saved.map(() => randomUUID());
  const used = saved.map((seat, index) => ({ seat, index })).filter(({ seat }) => typeOf.has(seat[0]));
  const sections = new Set(used.map(({ seat }) => seat[1]));
  await tx.eventSeat.createMany({
    data: used.map(({ seat: [band, section, row, number, position, x, y, accessible, blocked, limitedView], index }) => ({
      id: ids[index], eventId, eventTicketTypeId: typeOf.get(band)!, section, row, number, position, x, y, accessible, blocked, limitedView,
    })),
  });
  // Afterwards, because a companion seat can come before its wheelchair seat.
  const pairs = used.filter(({ seat }) => seat[10] !== null && typeOf.has(saved[seat[10]][0]));
  if (pairs.length > 0) {
    await tx.$executeRaw`
      UPDATE "event_seats" s SET "companionOfSeatId" = pair."main"
        FROM UNNEST(${pairs.map(({ index }) => ids[index])}::text[], ${pairs.map(({ seat }) => ids[seat[10]!])}::text[]) AS pair("companion", "main")
       WHERE s."id" = pair."companion"`;
  }

  const { sectionHeights, obstacles, ...layout } = hall.layout as unknown as Partial<SavedLayout>;
  const data = {
    ...layout,
    sectionHeights: json(Object.fromEntries(Object.entries((sectionHeights ?? {}) as object).filter(([section]) => sections.has(section)))),
    obstacles: json(obstacles ?? []),
    photos: json((hall.photos as unknown as SeatPhoto[]).filter((photo) => sections.has(photo.section))),
    planUrl: hall.planUrl,
  };
  const before = await tx.eventSeatLayout.findUnique({ where: { eventId } });
  if (before) await tx.eventSeatLayout.delete({ where: { eventId } });
  await tx.eventSeatLayout.create({ data: { ...data, eventId } });
  return { seats: used.length, filesBefore: before ? hallFiles(before) : null };
}
