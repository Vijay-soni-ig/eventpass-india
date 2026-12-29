import type { User } from "@prisma/client";
import { confirmedBusinessWhere } from "./expoPass";
import { prisma } from "./prisma";
import { listedBusinessWhere } from "../routes/publicExhibitorDirectory";
import { deleteStoredFile } from "./storage";
import { ownTickets } from "./unprovenEmail";

/**
 * My expo record: what a visitor did and noted at an event. Stamps, stall orders and ticket scans are read from where
 * they already are; only notes, photos and stalls added by hand are kept here. Nobody else can open it.
 */
export const MAX_PHOTOS_PER_STALL = 6;
export const MAX_PHOTOS_PER_EVENT = 60;

export async function deleteRecordFiles(references: string[]) {
  // The database already says they are gone; a file left behind must not turn that into an error.
  await Promise.all(references.map((reference) => deleteStoredFile(reference).catch((error) => console.error("A photo of an expo record could not be deleted:", error))));
}

/** The event, when this person has something to do with it: a ticket, a registration, or a record they already keep. */
export async function recordEvent(eventId: string, user: Pick<User, "id" | "emailVerifiedAt">) {
  const userId = user.id;
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { id: true, title: true, startDate: true, endDate: true, city: true, venue: true } });
  if (!event) return null;
  const [tickets, registrations, records] = await Promise.all([
    prisma.eventTicket.count({ where: { eventId, userId, status: { in: ["ACTIVE", "USED"] }, ...ownTickets(user) } }),
    prisma.eventRegistration.count({ where: { eventId, userId, status: "CONFIRMED" } }),
    prisma.expoRecordStall.count({ where: { eventId, userId, removedAt: null } }),
  ]);
  return tickets + registrations + records > 0 ? event : null;
}

type Visit = { stamped: boolean; scanned: boolean; orders: Array<{ id: string; number: number; total: number }>; at: Date };

/** What happened at the stalls by itself: a stamp, an order, or stall staff who scanned the ticket. */
async function visits(eventId: string, userId: string) {
  const [stamps, orders, scans] = await Promise.all([
    prisma.expoPassStamp.findMany({ where: { eventId, holder: { userId } }, select: { exhibitorBusinessId: true, createdAt: true } }),
    prisma.stallOrder.findMany({ where: { userId, status: { in: ["PAID", "HANDED_OVER"] }, shop: { eventId } }, select: { id: true, number: true, total: true, createdAt: true, shop: { select: { exhibitorBusinessId: true } } }, orderBy: { createdAt: "asc" } }),
    prisma.eventLead.findMany({ where: { eventId, visitorUserId: userId, exhibitorBusinessId: { not: null } }, select: { exhibitorBusinessId: true, capturedAt: true } }),
  ]);
  const found = new Map<string, Visit>();
  const at = (businessId: string, when: Date) => {
    const visit = found.get(businessId) ?? { stamped: false, scanned: false, orders: [], at: when };
    if (when > visit.at) visit.at = when;
    found.set(businessId, visit);
    return visit;
  };
  for (const row of stamps) at(row.exhibitorBusinessId, row.createdAt).stamped = true;
  for (const row of scans) at(row.exhibitorBusinessId!, row.capturedAt).scanned = true;
  for (const row of orders) at(row.shop.exhibitorBusinessId, row.createdAt).orders.push({ id: row.id, number: row.number, total: Number(row.total) });
  return found;
}

export async function readRecord(eventId: string, userId: string) {
  const [happened, rows] = await Promise.all([
    visits(eventId, userId),
    prisma.expoRecordStall.findMany({ where: { eventId, userId }, include: { photos: { orderBy: { createdAt: "asc" }, select: { id: true } } } }),
  ]);
  const own = new Map(rows.map((row) => [row.exhibitorBusinessId, row]));
  const shown = [...new Set([...happened.keys(), ...own.keys()])].filter((id) => {
    const removed = own.get(id)?.removedAt;
    return !removed || (happened.get(id)?.at ?? removed) > removed;
  });
  const businesses = await prisma.exhibitorBusiness.findMany({
    where: { OR: [{ id: { in: shown } }, confirmedBusinessWhere(eventId)] },
    select: {
      id: true, companyName: true, logoUrl: true, website: true, brochureUrl: true, products: true, suspended: true,
      participations: { where: { exhibition: { eventId } }, select: { stalls: { where: { status: "sold" }, select: { code: true } } } },
    },
    orderBy: { companyName: "asc" },
  });
  const listed = new Set((await prisma.exhibitorBusiness.findMany({ where: { AND: [listedBusinessWhere, { id: { in: shown } }] }, select: { id: true } })).map((row) => row.id));
  const names = businesses.map(({ participations, ...business }) => ({ ...business, companyName: business.companyName ?? "Exhibitor", stallCodes: participations.flatMap((row) => row.stalls.flatMap((stall) => stall.code ?? [])) }));
  const showing = new Set(shown);
  const stalls = names.filter((business) => showing.has(business.id)).map((business) => {
    const visit = happened.get(business.id);
    const row = own.get(business.id);
    const live = row && !row.removedAt ? row : undefined;
    const open = !business.suspended;
    return {
      businessId: business.id, companyName: business.companyName, stallCodes: business.stallCodes, products: business.products,
      logoUrl: open ? business.logoUrl : null, website: open ? business.website : null, brochureUrl: open ? business.brochureUrl : null, hasPage: listed.has(business.id),
      stamped: visit?.stamped ?? false, scanned: visit?.scanned ?? false, orders: visit?.orders ?? [],
      note: live?.note ?? null, photos: live?.photos.map((photo) => photo.id) ?? [],
      at: visit?.at ?? row!.createdAt,
    };
  }).sort((a, b) => Number(b.at) - Number(a.at));
  return { stalls, others: names.filter((business) => !showing.has(business.id) && !business.suspended).map(({ id, companyName, stallCodes }) => ({ businessId: id, companyName, stallCodes })) };
}

/** Takes stalls out, with their notes and photos. A stamp or an order itself stays where it is; it is just not shown here. */
export async function removeFromRecord(eventId: string, userId: string, businessIds: string[]) {
  const files = await prisma.$transaction(async (tx) => {
    const photos = await tx.expoRecordPhoto.findMany({ where: { stall: { eventId, userId, exhibitorBusinessId: { in: businessIds } } }, select: { id: true, fileRef: true } });
    await tx.expoRecordPhoto.deleteMany({ where: { id: { in: photos.map((photo) => photo.id) } } });
    const removedAt = new Date();
    await tx.expoRecordStall.createMany({ data: businessIds.map((exhibitorBusinessId) => ({ eventId, userId, exhibitorBusinessId })), skipDuplicates: true });
    await tx.expoRecordStall.updateMany({ where: { eventId, userId, exhibitorBusinessId: { in: businessIds } }, data: { note: null, removedAt } });
    return photos.map((photo) => photo.fileRef);
  });
  await deleteRecordFiles(files);
}
