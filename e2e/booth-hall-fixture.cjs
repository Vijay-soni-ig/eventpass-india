// A live exhibition of its own for the visitor-route and booth-design tests in e2e/floor-plan.spec.ts: one hall with a
// published plan, an entrance, restrooms, and three exhibitors on their stalls. The seeded exhibition has no exhibitor
// on a stall, and changing it would show in other specs. Made again from nothing each time, and removed afterwards.
const { PrismaClient } = require("../server/node_modules/@prisma/client");
const { at } = require("./seed-dates.cjs");

const EVENT_ID = "e2e-booth-hall-event-001";
const EXHIBITION_ID = "e2e-booth-hall-exhibition-001";
const PARTICIPATION_ID = "e2e-booth-hall-participation-1";
const COMPANIES = ["seed-exhibitor-biz-1", "seed-exhibitor-biz-2", "seed-exhibitor-biz-3"];

async function withDatabase(work) {
  const prisma = new PrismaClient();
  try {
    return await work(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

async function clear(prisma) {
  await prisma.exhibition.deleteMany({ where: { id: EXHIBITION_ID } });
  await prisma.event.deleteMany({ where: { id: EVENT_ID } });
}

const removeBoothHall = () => withDatabase(clear);

const createBoothHall = () =>
  withDatabase(async (prisma) => {
    await clear(prisma);
    const shared = {
      organizerId: "5eed0000-0000-4000-8000-000000000001",
      ownerId: "seed-user-org1-owner",
      description: "Fixture for the visitor route and booth design tests.",
      startDate: at("2026-12-22T00:00:00.000Z"),
      endDate: at("2026-12-23T00:00:00.000Z"),
      venue: "Bengaluru Exhibition Centre",
      city: "Bengaluru",
      visibility: "public",
    };
    const name = "E2E Booth Hall Expo";
    await prisma.event.create({
      data: { id: EVENT_ID, ...shared, title: name, slug: EVENT_ID, eventType: "EXHIBITION", status: "PUBLISHED", timezone: "Asia/Kolkata" },
    });
    await prisma.exhibition.create({ data: { id: EXHIBITION_ID, ...shared, name, status: "live", eventId: EVENT_ID } });
    await prisma.eventModuleEnablement.createMany({
      data: ["EXHIBITION", "FLOOR_PLAN", "EXHIBITORS"].map((moduleType) => ({ eventId: EVENT_ID, moduleType, enabled: true })),
    });
    const hall = await prisma.exhibitionHall.create({ data: { exhibitionId: EXHIBITION_ID, name: "East Hall" } });
    const plan = await prisma.floorPlan.create({
      data: { exhibitionId: EXHIBITION_ID, hallId: hall.id, name: "E2E draft 7", status: "published", canvasWidth: 1000, canvasHeight: 700, scaleMetresPerUnit: 0.03, publishedAt: new Date() },
    });
    await prisma.floorPlanElement.createMany({
      data: [
        { floorPlanId: plan.id, type: "entrance", label: "Main gate", x: 40, y: 620, width: 160, height: 50 },
        { floorPlanId: plan.id, type: "restroom", label: "Restrooms", x: 840, y: 40, width: 120, height: 100 },
      ],
    });
    for (let i = 0; i < 4; i += 1) {
      const exhibitorBusinessId = COMPANIES[i];
      const participation =
        exhibitorBusinessId &&
        (await prisma.exhibitionExhibitor.create({
          data: { id: PARTICIPATION_ID.replace(/1$/, String(i + 1)), exhibitionId: EXHIBITION_ID, exhibitorBusinessId, status: "confirmed", confirmedAt: new Date() },
        }));
      const stall = await prisma.stall.create({
        data: { exhibitionId: EXHIBITION_ID, code: `R-${i + 1}`, stallType: "standard", size: "3 x 3 m", price: 20000, status: participation ? "sold" : "available", exhibitionExhibitorId: participation?.id },
      });
      await prisma.floorPlanObject.create({ data: { floorPlanId: plan.id, stallId: stall.id, x: 100 + i * 200, y: 300, width: 100, height: 100 } });
    }
  });

module.exports = { createBoothHall, removeBoothHall, EVENT_ID, EXHIBITION_ID, PARTICIPATION_ID };
