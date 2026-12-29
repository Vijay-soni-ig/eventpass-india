import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { enqueueNotificationIntent } from "./notificationOutboxService";
import { PUBLIC_EVENT_STATUSES } from "./eventLifecycle";

export const FOLLOWER_CHECK_EVERY_MS = 5 * 60_000;
/** Only a fresh booking is news: somebody who follows later is not told about old ones. */
const FRESH_DAYS = 7;
const BATCH = 200;
let lastCheckAt = 0;

/**
 * "Kaveri Textiles will be at Surat Expo": one notice per business and expo to the people who follow that business,
 * once its place is confirmed and the expo can be seen by everyone. The key is the pair, so paying in parts, a second
 * worker, or leaving and coming back never tells people twice. A business that is no longer listed sends nothing.
 */
export async function runExhibitorFollowerTick(now = new Date(), { force = false, businessId }: { force?: boolean; businessId?: string } = {}): Promise<number> {
  if (!force && now.getTime() - lastCheckAt < FOLLOWER_CHECK_EVERY_MS) return 0;
  lastCheckAt = now.getTime();
  const since = new Date(now.getTime() - FRESH_DAYS * 24 * 60 * 60_000);
  const rows = await prisma.$queryRaw<Array<{ business_id: string; company: string; event_id: string; title: string; city: string | null; start: Date | null }>>`
    SELECT DISTINCT b."id" AS business_id, b."companyName" AS company, e."id" AS event_id, e."title", e."city", e."startDate" AS start
      FROM (
        SELECT x."exhibitorBusinessId" AS business_id, h."eventId" AS event_id, x."confirmedAt" AS confirmed_at
          FROM exhibition_exhibitors x JOIN exhibitions h ON h."id" = x."exhibitionId" WHERE x."status" = 'confirmed'
        UNION ALL
        SELECT p."exhibitorBusinessId", p."eventId", p."confirmedAt" FROM event_exhibitor_participations p WHERE p."status" = 'CONFIRMED'
      ) c
      JOIN exhibitor_businesses b ON b."id" = c.business_id
      JOIN events e ON e."id" = c.event_id
     WHERE c.confirmed_at >= ${since}
       AND b."directoryListed" AND NOT b."suspended" AND b."kycWorkflowStatus" = 'verified' AND b."companyName" IS NOT NULL
       AND e."status"::text IN (${Prisma.join([...PUBLIC_EVENT_STATUSES])}) AND e."visibility"::text = 'public' AND e."archivedAt" IS NULL
       AND COALESCE(e."endDate", e."startDate", ${now}) >= ${new Date(now.getTime() - 24 * 60 * 60_000)}
       AND EXISTS (SELECT 1 FROM exhibitor_follows f WHERE f."exhibitorBusinessId" = b."id")
       AND NOT EXISTS (SELECT 1 FROM notification_intents i WHERE i.idempotency_key = 'exhibitor-joins:' || e."id" || ':' || b."id")
       ${businessId ? Prisma.sql`AND b."id" = ${businessId}` : Prisma.empty}
     LIMIT ${BATCH}`;
  for (const row of rows) {
    const key = `exhibitor-joins:${row.event_id}:${row.business_id}`;
    const when = [row.start ? row.start.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null, row.city].filter(Boolean).join(", ");
    await enqueueNotificationIntent({
      eventKey: key,
      idempotencyKey: key,
      eventType: "EXHIBITOR_JOINS_EVENT",
      entityType: "ExhibitorBusiness",
      entityId: row.business_id,
      payload: {
        exhibitorBusinessId: row.business_id,
        title: `${row.company} will be at ${row.title}`,
        message: `${row.company}, which you follow, has a place at ${row.title}${when ? ` (${when})` : ""}.`,
        actionUrl: `/event/${row.event_id}`,
      },
    });
  }
  return rows.length;
}
