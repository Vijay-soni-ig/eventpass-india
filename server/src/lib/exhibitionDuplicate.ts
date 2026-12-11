import type { Prisma } from "@prisma/client";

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
