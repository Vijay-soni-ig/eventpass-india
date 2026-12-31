import type { Prisma } from "@prisma/client";
import { linkNewEventToExhibition } from "./eventMapping";

/**
 * Everything a duplicated exhibition carries over besides its details, ticket types and stalls: the public page's
 * content, the booking add-ons, and each hall's floor plan. The copy is a starting point for the next edition, so the
 * floor plans come over as drafts (nothing is published on its own) placed on the copied stalls. Images are shared by
 * reference: uploaded files are only ever deleted when an upload itself fails, never when content is removed.
 */
export async function copyExhibitionExtras(
  tx: Prisma.TransactionClient,
  sourceId: string,
  copyId: string,
  /** Source stall id → copied stall id. */
  stallIdMap: Map<string, string>,
): Promise<{ halls: number; floorPlans: number }> {
  const [faqs, highlights, audiences, media, schedules, addOns, halls] = await Promise.all([
    tx.exhibitionFAQ.findMany({ where: { exhibitionId: sourceId } }),
    tx.exhibitionHighlight.findMany({ where: { exhibitionId: sourceId } }),
    tx.exhibitionAudience.findMany({ where: { exhibitionId: sourceId } }),
    tx.exhibitionMedia.findMany({ where: { exhibitionId: sourceId } }),
    tx.exhibitionSchedule.findMany({ where: { exhibitionId: sourceId } }),
    tx.exhibitionAddOn.findMany({ where: { exhibitionId: sourceId, archivedAt: null } }),
    tx.exhibitionHall.findMany({
      where: { exhibitionId: sourceId },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      include: { floorPlans: { where: { status: { in: ["draft", "published"] } }, include: { objects: true, elements: true } } },
    }),
  ]);

  if (faqs.length) {
    await tx.exhibitionFAQ.createMany({ data: faqs.map(({ question, answer, sortOrder, active }) => ({ exhibitionId: copyId, question, answer, sortOrder, active })) });
  }
  if (highlights.length) {
    await tx.exhibitionHighlight.createMany({ data: highlights.map(({ title, description, iconKey, sortOrder, active }) => ({ exhibitionId: copyId, title, description, iconKey, sortOrder, active })) });
  }
  if (audiences.length) {
    await tx.exhibitionAudience.createMany({ data: audiences.map(({ name, description, sortOrder, active }) => ({ exhibitionId: copyId, name, description, sortOrder, active })) });
  }
  if (media.length) {
    await tx.exhibitionMedia.createMany({ data: media.map(({ imageUrl, altText, caption, sortOrder, active }) => ({ exhibitionId: copyId, imageUrl, altText, caption, sortOrder, active })) });
  }
  if (schedules.length) {
    await tx.exhibitionSchedule.createMany({
      data: schedules.map(({ date, startTime, endTime, title, description, sortOrder, active }) => ({ exhibitionId: copyId, date, startTime, endTime, title, description, sortOrder, active })),
    });
  }
  if (addOns.length) {
    await tx.exhibitionAddOn.createMany({
      data: addOns.map(({ name, description, price, maxQuantityPerBooking, availableFrom, availableUntil, sortOrder, status }) => ({
        exhibitionId: copyId, name, description, price, maxQuantityPerBooking, availableFrom, availableUntil, sortOrder, status,
      })),
    });
  }

  let floorPlans = 0;
  for (const hall of halls) {
    const newHall = await tx.exhibitionHall.create({ data: { exhibitionId: copyId, name: hall.name, sortOrder: hall.sortOrder } });
    // The work in progress if there is one, otherwise what was live.
    const source = hall.floorPlans.find((plan) => plan.status === "draft") ?? hall.floorPlans.find((plan) => plan.status === "published");
    if (!source) continue;
    const plan = await tx.floorPlan.create({
      data: {
        exhibitionId: copyId,
        hallId: newHall.id,
        name: source.name,
        status: "draft",
        version: 1,
        backgroundUrl: source.backgroundUrl,
        backgroundOpacity: source.backgroundOpacity,
        backgroundBrightness: source.backgroundBrightness,
        backgroundFit: source.backgroundFit,
        scaleMetresPerUnit: source.scaleMetresPerUnit,
        canvasWidth: source.canvasWidth,
        canvasHeight: source.canvasHeight,
      },
    });
    floorPlans += 1;
    const objects = source.objects.flatMap((object) => {
      const stallId = stallIdMap.get(object.stallId);
      return stallId
        ? [{ floorPlanId: plan.id, stallId, x: object.x, y: object.y, width: object.width, height: object.height, rotation: object.rotation, zIndex: object.zIndex, labelVisible: object.labelVisible }]
        : [];
    });
    if (objects.length) await tx.floorPlanObject.createMany({ data: objects });
    if (source.elements.length) {
      await tx.floorPlanElement.createMany({
        data: source.elements.map(({ type, label, x, y, width, height, rotation, zIndex }) => ({ floorPlanId: plan.id, type, label, x, y, width, height, rotation, zIndex })),
      });
    }
  }
  return { halls: halls.length, floorPlans };
}

export type ExhibitionToCopy = Prisma.ExhibitionGetPayload<{
  include: { ticketTypes: true; stalls: true; event: { select: { id: true; venueId: true } } };
}>;

/**
 * A new draft exhibition (with its linked event) that copies `existing`: details, ticket types, stalls, page content,
 * add-ons and floor plans. The caller has already taken the organizer's entitlement lock and checked its limits.
 * Used by "Duplicate" and by "Repeat" (a series), which only differ in the name, dates and city they give the copy.
 */
export async function copyExhibitionInTx(
  tx: Prisma.TransactionClient,
  existing: ExhibitionToCopy,
  options: { ownerId: string; name: string; startDate: Date | null; endDate: Date | null; city: string | null },
) {
  const copy = await tx.exhibition.create({
    data: {
      ownerId: options.ownerId,
      organizerId: existing.organizerId,
      name: options.name,
      category: existing.category,
      description: existing.description,
      venue: existing.venue,
      city: options.city,
      startDate: options.startDate,
      endDate: options.endDate,
      status: "draft",
      visibility: existing.visibility,
      refundPolicy: existing.refundPolicy,
      terms: existing.terms,
      coverImageUrl: existing.coverImageUrl,
      floorPlanUrl: existing.floorPlanUrl,
      ticketTypes: {
        // Sale dates belong to the copied edition's calendar, so the new edition starts without them.
        create: existing.ticketTypes.map((t) => ({ name: t.name, allDays: t.allDays, description: t.description, price: t.price, quantity: t.quantity, taxPercent: t.taxPercent, visible: t.visible })),
      },
    },
  });
  // Stalls one by one, so each copied floor plan can be placed on the matching new stall.
  const stallIdMap = new Map<string, string>();
  for (const s of existing.stalls) {
    const created = await tx.stall.create({
      data: {
        exhibitionId: copy.id,
        code: s.code,
        stallType: s.stallType,
        size: s.size,
        zone: s.zone,
        features: s.features,
        note: s.note,
        price: s.price,
        posX: s.posX,
        posY: s.posY,
        width: s.width,
        height: s.height,
      },
      select: { id: true },
    });
    stallIdMap.set(s.id, created.id);
  }
  await copyExhibitionExtras(tx, existing.id, copy.id, stallIdMap);
  // Keep the Universal Event foundation invariant: every new Exhibition has its paired Event linked in the same transaction.
  await linkNewEventToExhibition(tx, copy, existing.event?.venueId ?? null);
  return tx.exhibition.findUniqueOrThrow({ where: { id: copy.id }, include: { event: { select: { id: true, venueId: true } } } });
}
