import { holdIsActive } from "./stallHolds";
import { Prisma } from "@prisma/client";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "./prisma";
import { publicBoothDesign, type PublicBoothDesign } from "./boothDesign";

// Phase 29 (FP-04) — shared "get published floor plan" query, extracted out
// of server/src/routes/public.ts's GET /exhibitions/:id/floor-plan so the
// authenticated exhibitor-side GET /:id/floor-plan in
// exhibitorParticipations.ts can read the exact same published floor plan
// without re-implementing (and risking drift from) this raw-SQL shape.
//
// `floor_plans`/`floor_plan_objects` are managed via raw SQL (see
// floorPlanLayout.ts) because their Prisma client models aren't wired up for
// app-level use yet. Their columns are already declared as quoted camelCase
// identifiers in the FP-02 migration (e.g. "canvasWidth", "publishedAt"), so
// no snake_case-vs-camelCase aliasing mismatch exists here; DECIMAL columns
// are still explicitly Number()-converted below since $queryRaw returns them
// as Prisma.Decimal, never left as-is or restated as a mismatched TS type.
// Only the public-safe stall fields are ever attached to an object — never
// buyerName/buyerEmail.
//
// This function performs NO exhibition-level authorization/visibility check
// of its own — callers (the public route, the exhibitor route) are
// responsible for verifying the caller may see this exhibitionId's floor
// plan before calling this, since the right check differs per caller (public
// visibility rules vs. an exhibitor's own participation ownership).
export type PublishedFloorPlanExhibitor = {
  name: string;
  logoUrl: string | null;
  /** Never true for a suspended business. */
  verified: boolean;
  /** What they exhibit, comma separated; null when they have not said or are suspended. */
  products: string | null;
  /** Only for a business listed in the public exhibitor directory (its own choice): its directory id, line and website. */
  directory?: { id: string; tagline: string | null; website: string | null };
  /** How their stall looks in the 3D hall, once the organizer approved it. */
  booth?: PublicBoothDesign;
};

export type PublishedFloorPlanStall = {
  /** Who is exhibiting from a sold stall. Only confirmed exhibitors are ever named, and only by their public company name. */
  exhibitor?: PublishedFloorPlanExhibitor | null;
  /** True only in the exhibitor view of the participation the stall is held for. */
  heldForYou?: boolean;
  id: string;
  code: string | null;
  stallType: string | null;
  /** Free-text size label the organizer entered (for example "3 x 3 m"); null when none. */
  size: string | null;
  /** Organizer-defined grouping, or null. */
  zone: string | null;
  /** Facility tags (power, water, ...) the organizer set; empty when none. */
  features: string[];
  /** Short organizer note, or null. */
  note: string | null;
  price: number;
  status: string;
};

export type PublishedFloorPlanObject = {
  id: string;
  stallId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  labelVisible: boolean;
  stall: PublishedFloorPlanStall | null;
};

export type PublishedFloorPlanElement = {
  id: string;
  type: string;
  label: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
};

export type PublishedFloorPlanResult = {
  id: string;
  /** The hall this plan belongs to. */
  hall: { id: string; name: string };
  name: string;
  canvasWidth: number;
  canvasHeight: number;
  backgroundUrl: string | null;
  backgroundOpacity: number;
  backgroundBrightness: number;
  backgroundFit: string;
  /** Metres per canvas unit, or null when the plan is not calibrated. */
  scaleMetresPerUnit: number | null;
  publishedAt: Date | null;
  objects: PublishedFloorPlanObject[];
  elements: PublishedFloorPlanElement[];
};

type PublishedPlanRow = {
  id: string;
  name: string;
  canvasWidth: Prisma.Decimal;
  canvasHeight: Prisma.Decimal;
  backgroundUrl: string | null;
  backgroundOpacity: number;
  backgroundBrightness: number;
  backgroundFit: string;
  scaleMetresPerUnit: Prisma.Decimal | null;
  publishedAt: Date | null;
  hallId: string;
  hallName: string;
};

type FloorPlanQueryClient = PrismaClient | Prisma.TransactionClient;

type StallRow = { id: string; code: string | null; stallType: string | null; size: string | null; zone: string | null; features: string[] | null; note: string | null; price: Prisma.Decimal; status: string; heldForId: string | null; heldUntil: Date | null };

/** What a visitor or exhibitor may see of a stall; an active organizer hold reads as reserved to everyone but the holder. */
function publicStall(stall: StallRow, viewerParticipationId?: string): PublishedFloorPlanStall {
  const held = stall.status === "available" && holdIsActive(stall);
  const forViewer = held && !!viewerParticipationId && stall.heldForId === viewerParticipationId;
  return {
    id: stall.id,
    code: stall.code,
    stallType: stall.stallType,
    size: stall.size,
    zone: stall.zone,
    features: stall.features ?? [],
    note: stall.note,
    price: Number(stall.price),
    status: held && !forViewer ? "reserved" : stall.status,
    ...(forViewer ? { heldForYou: true } : {}),
  };
}

async function loadPublishedPlan(plan: PublishedPlanRow, db: FloorPlanQueryClient, viewerParticipationId?: string): Promise<PublishedFloorPlanResult> {

  const objects = await db.$queryRaw<
    Array<{ id: string; stallId: string; x: Prisma.Decimal; y: Prisma.Decimal; width: Prisma.Decimal; height: Prisma.Decimal; rotation: Prisma.Decimal; zIndex: number; labelVisible: boolean }>
  >(Prisma.sql`
    SELECT id, "stallId", x, y, width, height, rotation, "zIndex", "labelVisible"
    FROM "floor_plan_objects"
    WHERE "floorPlanId" = ${plan.id}
    ORDER BY "zIndex" ASC, "createdAt" ASC
  `);

  const elements = await db.$queryRaw<
    Array<{ id: string; type: string; label: string | null; x: Prisma.Decimal; y: Prisma.Decimal; width: Prisma.Decimal; height: Prisma.Decimal; rotation: Prisma.Decimal; zIndex: number }>
  >(Prisma.sql`
    SELECT id, type::text AS type, label, x, y, width, height, rotation, "zIndex"
    FROM "floor_plan_elements"
    WHERE "floorPlanId" = ${plan.id}
    ORDER BY "zIndex" ASC, "createdAt" ASC, id ASC
  `);

  const stallIds = objects.map((object) => object.stallId);
  const stalls = stallIds.length
    ? await db.$queryRaw<Array<{ id: string; code: string | null; stallType: string | null; size: string | null; zone: string | null; features: string[] | null; note: string | null; price: Prisma.Decimal; status: string; heldForId: string | null; heldUntil: Date | null }>>(Prisma.sql`
        SELECT id, code, "stallType", size, zone, features, note, price, status, "heldForId", "heldUntil" FROM "stalls" WHERE id IN (${Prisma.join(stallIds)})
      `)
    : [];
  const stallsById = new Map(stalls.map((stall) => [stall.id, stall]));

  // Sold stalls of confirmed exhibitors carry the exhibitor's public name, so visitors can see who is where.
  const soldIds = stalls.filter((stall) => stall.status === "sold").map((stall) => stall.id);
  const exhibitors = soldIds.length
    ? await db.$queryRaw<Array<{ stallId: string; businessId: string; companyName: string | null; logoUrl: string | null; verified: boolean; products: string | null; listed: boolean; tagline: string | null; website: string | null; boothDesign: unknown }>>(Prisma.sql`
        SELECT s.id AS "stallId", b.id AS "businessId", b."companyName" AS "companyName", b."logoUrl" AS "logoUrl", (b."kycStatus" = 'verified' AND NOT b.suspended) AS verified, CASE WHEN b.suspended THEN NULL ELSE b.products END AS products,
               (b."directoryListed" AND NOT b.suspended AND b."kycWorkflowStatus" = 'verified') AS listed, b."directoryTagline" AS tagline, b.website,
               CASE WHEN b.suspended THEN NULL ELSE bd."approvedDesign" END AS "boothDesign"
        FROM "stalls" s
        JOIN "exhibition_exhibitors" ee ON ee.id = s."exhibitionExhibitorId" AND ee.status = 'confirmed'
        JOIN "exhibitor_businesses" b ON b.id = ee."exhibitorBusinessId"
        LEFT JOIN "booth_designs" bd ON bd."participationId" = ee.id
        WHERE s.id IN (${Prisma.join(soldIds)})
      `)
    : [];
  const exhibitorByStall = new Map(exhibitors.filter((row) => row.companyName?.trim()).map((row): [string, PublishedFloorPlanExhibitor] => {
    const booth = row.boothDesign ? publicBoothDesign(row.boothDesign) : null;
    return [row.stallId, {
      name: row.companyName!.trim(),
      logoUrl: row.logoUrl,
      verified: row.verified,
      products: row.products,
      ...(row.listed ? { directory: { id: row.businessId, tagline: row.tagline || null, website: row.website || null } } : {}),
      ...(booth ? { booth } : {}),
    }];
  }));

  return {
    id: plan.id,
    hall: { id: plan.hallId, name: plan.hallName },
    name: plan.name,
    canvasWidth: Number(plan.canvasWidth),
    canvasHeight: Number(plan.canvasHeight),
    backgroundUrl: plan.backgroundUrl,
    backgroundOpacity: plan.backgroundOpacity,
    backgroundBrightness: plan.backgroundBrightness,
    backgroundFit: plan.backgroundFit,
    scaleMetresPerUnit: plan.scaleMetresPerUnit === null ? null : Number(plan.scaleMetresPerUnit),
    publishedAt: plan.publishedAt,
    elements: elements.map((element) => ({
      id: element.id,
      type: element.type,
      label: element.label,
      x: Number(element.x),
      y: Number(element.y),
      width: Number(element.width),
      height: Number(element.height),
      rotation: Number(element.rotation),
      zIndex: element.zIndex,
    })),
    objects: objects.map((object) => {
      const stall = stallsById.get(object.stallId);
      return {
        id: object.id,
        stallId: object.stallId,
        x: Number(object.x),
        y: Number(object.y),
        width: Number(object.width),
        height: Number(object.height),
        rotation: Number(object.rotation),
        zIndex: object.zIndex,
        labelVisible: object.labelVisible,
        stall: stall ? { ...publicStall(stall, viewerParticipationId), ...(exhibitorByStall.has(stall.id) ? { exhibitor: exhibitorByStall.get(stall.id) } : {}) } : null,
      };
    }),
  };
}

/**
 * Every hall's published plan for an exhibition, in hall order (a hall without a
 * published plan is simply absent). Same authorization contract as before: callers
 * decide whether the caller may see this exhibition at all.
 */
export async function getPublishedFloorPlans(exhibitionId: string, db: FloorPlanQueryClient = prisma, viewerParticipationId?: string): Promise<PublishedFloorPlanResult[]> {
  const plans = await db.$queryRaw<PublishedPlanRow[]>(Prisma.sql`
    SELECT p.id, p.name, p."canvasWidth", p."canvasHeight", p."backgroundUrl", p."backgroundOpacity", p."backgroundBrightness", p."backgroundFit", p."scaleMetresPerUnit", p."publishedAt",
           h.id AS "hallId", h.name AS "hallName"
    FROM "floor_plans" p
    JOIN "exhibition_halls" h ON h.id = p."hallId"
    WHERE p."exhibitionId" = ${exhibitionId} AND p.status = 'published'
    ORDER BY h."sortOrder" ASC, h."createdAt" ASC, h.id ASC
  `);
  return Promise.all(plans.map((plan) => loadPublishedPlan(plan, db, viewerParticipationId)));
}

/** The first hall's published plan (kept for callers that predate halls). */
export async function getPublishedFloorPlan(exhibitionId: string, db: FloorPlanQueryClient = prisma, viewerParticipationId?: string): Promise<PublishedFloorPlanResult | null> {
  const plans = await getPublishedFloorPlans(exhibitionId, db, viewerParticipationId);
  return plans[0] ?? null;
}
