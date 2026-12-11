import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

function assertBounds(x: number, y: number, width: number, height: number, canvasWidth: number, canvasHeight: number, rotation = 0) {
  // Stored coordinates describe the unrotated rectangle. Validate the rotated
  // visual footprint around its center as well, to prevent clipped objects.
  const radians = (rotation * Math.PI) / 180;
  const rotatedWidth = Math.abs(width * Math.cos(radians)) + Math.abs(height * Math.sin(radians));
  const rotatedHeight = Math.abs(width * Math.sin(radians)) + Math.abs(height * Math.cos(radians));
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const left = centerX - rotatedWidth / 2;
  const top = centerY - rotatedHeight / 2;
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || left < 0 || top < 0 || left + rotatedWidth > canvasWidth || top + rotatedHeight > canvasHeight) {
    throw Object.assign(new Error("Floor plan object must remain within canvas bounds, including rotation"), { status: 400 });
  }
}

export function bookedStallsMissingMessage(codes: Array<string | null>): string {
  const named = codes.map((code) => code ?? "without a code");
  const list = named.length <= 5 ? named.join(", ") : `${named.slice(0, 5).join(", ")} and ${named.length - 5} more`;
  return `${named.length === 1 ? "Stall" : "Stalls"} ${list} ${named.length === 1 ? "is" : "are"} reserved or sold on the live plan but not on this draft. Place ${named.length === 1 ? "it" : "them"} again before publishing.`;
}

/**
 * Publishes a draft floor plan, archiving whichever plan (if any) was
 * previously published for the same hall — a legitimate, wanted outcome
 * when publish calls happen one after another (see
 * phase28_floorPlanRegressions.test.ts: "publishing a new draft archives the
 * previously-published plan").
 *
 * The bug this guards against is two publish calls racing: both see "no plan
 * published yet", so a lock alone (even SERIALIZABLE isolation) can't tell
 * the two cases apart — whichever transaction runs second still legitimately
 * archives-and-supersedes the other from its own point of view, silently
 * producing two successes instead of one success and one conflict (see
 * phase29_floorPlanPublishConcurrency.test.ts).
 *
 * Fixed with optimistic concurrency: snapshot which plan (if any) is
 * published *before* queuing behind any concurrent publisher, then serialize
 * with a blocking exhibition-scoped advisory lock, then re-read the same
 * snapshot. If it changed while we were waiting, some other request
 * published in the same window we started in — reject. If it's unchanged, no
 * one raced us (whether this is the very first publish, or one made well
 * after a prior publish already settled), so archive-and-publish is a
 * normal, intentional supersede.
 *
 * Exported as a plain function (rather than only reachable via the HTTP
 * route) so tests can call it directly with Promise.all to force genuine
 * concurrent execution — two fetch() calls fired via Promise.all do not
 * reliably overlap at the server (HTTP/connection-setup jitter routinely
 * lets one request's entire round trip finish before the other's handler
 * even starts), which made an HTTP-level version of the race test flaky.
 */
export async function publishFloorPlan(exhibitionId: string, floorPlanId: string, expectedVersion: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Publishing is per hall: each hall has its own single published plan, so halls
    // publish independently and never archive each other's plans. A plan's hall never changes.
    const owner = await tx.$queryRaw<Array<{ hallId: string }>>(Prisma.sql`
      SELECT "hallId" FROM "floor_plans" WHERE id = ${floorPlanId} AND "exhibitionId" = ${exhibitionId} LIMIT 1
    `);
    if (owner.length === 0) throw Object.assign(new Error("Floor plan not found"), { status: 404 });
    const hallId = owner[0].hallId;

    const before = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM "floor_plans" WHERE "hallId" = ${hallId} AND status = 'published' LIMIT 1
    `);
    const publishedBeforeId = before[0]?.id ?? null;

    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`floor-plan-publish:${hallId}`}, 0))
    `);

    const after = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM "floor_plans" WHERE "hallId" = ${hallId} AND status = 'published' LIMIT 1
    `);
    const publishedAfterId = after[0]?.id ?? null;
    if (publishedAfterId !== publishedBeforeId) {
      throw Object.assign(new Error("Another floor plan was published concurrently. Please refresh and try again."), { status: 409 });
    }

    const plan = await tx.$queryRaw<Array<{ id: string; status: string; canvasWidth: number; canvasHeight: number; version: number }>>(Prisma.sql`
      SELECT id, status, "canvasWidth", "canvasHeight", version FROM "floor_plans"
      WHERE id = ${floorPlanId} AND "exhibitionId" = ${exhibitionId} FOR UPDATE
    `);
    if (plan.length === 0) throw Object.assign(new Error("Floor plan not found"), { status: 404 });
    if (plan[0].status !== "draft") throw Object.assign(new Error("Only draft floor plans can be published"), { status: 409 });
    if (plan[0].version !== expectedVersion) {
      throw Object.assign(new Error("Floor plan changed since you loaded it. Refresh and try again."), { status: 409, code: "FLOOR_PLAN_VERSION_CONFLICT" });
    }
    const objects = await tx.$queryRaw<Array<{ id: string; stallId: string; x: number; y: number; width: number; height: number; rotation: Prisma.Decimal }>>(Prisma.sql`
      SELECT id, "stallId", x, y, width, height, rotation FROM "floor_plan_objects" WHERE "floorPlanId" = ${floorPlanId}
    `);
    if (objects.length === 0) throw Object.assign(new Error("At least one stall must be mapped before publishing"), { status: 400 });
    const stallIds = objects.map((object) => object.stallId);
    const stalls = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT id FROM "stalls" WHERE "exhibitionId" = ${exhibitionId} AND id IN (${Prisma.join(stallIds)})
    `);
    if (stalls.length !== stallIds.length) throw Object.assign(new Error("One or more floor plan objects reference a stall outside this exhibition"), { status: 400 });
    for (const object of objects) assertBounds(Number(object.x), Number(object.y), Number(object.width), Number(object.height), Number(plan[0].canvasWidth), Number(plan[0].canvasHeight), Number(object.rotation));
    const elements = await tx.$queryRaw<Array<{ x: number; y: number; width: number; height: number; rotation: Prisma.Decimal }>>(Prisma.sql`
      SELECT x, y, width, height, rotation FROM "floor_plan_elements" WHERE "floorPlanId" = ${floorPlanId}
    `);
    for (const element of elements) assertBounds(Number(element.x), Number(element.y), Number(element.width), Number(element.height), Number(plan[0].canvasWidth), Number(plan[0].canvasHeight), Number(element.rotation));

    // Exhibitors who reserved or bought a stall on the live map must still find it there.
    if (publishedBeforeId) {
      const dropped = await tx.$queryRaw<Array<{ code: string | null }>>(Prisma.sql`
        SELECT s.code FROM "floor_plan_objects" o
        JOIN "stalls" s ON s.id = o."stallId"
        WHERE o."floorPlanId" = ${publishedBeforeId}
          AND s.status IN ('reserved', 'sold')
          AND o."stallId" NOT IN (${Prisma.join(stallIds)})
        ORDER BY s.code
      `);
      if (dropped.length > 0) {
        throw Object.assign(new Error(bookedStallsMissingMessage(dropped.map((row) => row.code))), {
          status: 409,
          code: "BOOKED_STALLS_NOT_PLACED",
          stalls: dropped.map((row) => row.code),
        });
      }
    }

    await tx.$executeRaw(Prisma.sql`
      UPDATE "floor_plans" SET status = 'archived', "updatedAt" = CURRENT_TIMESTAMP
      WHERE "hallId" = ${hallId} AND status = 'published' AND id <> ${floorPlanId}
    `);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "floor_plans" SET status = 'published', "publishedAt" = CURRENT_TIMESTAMP, version = version + 1, "updatedAt" = CURRENT_TIMESTAMP
      WHERE id = ${floorPlanId} AND "exhibitionId" = ${exhibitionId}
    `);
  });
}
