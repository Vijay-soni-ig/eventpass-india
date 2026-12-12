import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

// The Leads page shows one business (the one picked in the selector). Its list and export now follow the
// X-Exhibitor-Business-Id header, like the lead totals above them; without the header every business is included.

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const organizerIds: string[] = [];
const participationIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await prisma.lead.deleteMany({ where: { exhibitionExhibitorId: { in: participationIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const get = (path: string, token: string, businessId?: string) =>
  fetch(`${baseUrl}${path}`, { headers: { Authorization: `Bearer ${token}`, ...(businessId ? { "X-Exhibitor-Business-Id": businessId } : {}) } });

test("the lead list and export follow the selected business, and refuse one the caller is not in", async () => {
  const org = await bootstrapOrganizer(baseUrl, "lead-header-org", ts);
  organizerIds.push(org.organizerId);
  const first = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "lead-header-a", ts);
  const second = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "lead-header-b", ts);
  participationIds.push(first.participationId, second.participationId);
  const businessA = (await prisma.exhibitorBusiness.findFirstOrThrow({ where: { ownerId: first.userId } })).id;
  const businessB = (await prisma.exhibitorBusiness.findFirstOrThrow({ where: { ownerId: second.userId } })).id;
  await prisma.exhibitorMembership.create({ data: { exhibitorBusinessId: businessB, userId: first.userId, role: "admin", status: "active" } });
  await prisma.lead.create({ data: { exhibitionExhibitorId: first.participationId, visitorName: `Lead A ${ts}`, source: "manual" } });
  await prisma.lead.create({ data: { exhibitionExhibitorId: second.participationId, visitorName: `Lead B ${ts}`, source: "manual" } });

  const names = async (res: Response) => ((await res.json()) as { leads: { visitorName: string }[] }).leads.map((l) => l.visitorName).sort();

  assert.deepEqual(await names(await get("/api/leads", first.token)), [`Lead A ${ts}`, `Lead B ${ts}`], "no header: every business, as before");
  assert.deepEqual(await names(await get("/api/leads", first.token, businessB)), [`Lead B ${ts}`]);

  const csv = await (await get("/api/leads/export", first.token, businessA)).text();
  assert.ok(csv.includes(`Lead A ${ts}`) && !csv.includes(`Lead B ${ts}`), csv);

  // The second owner is not in business A.
  assert.equal((await get("/api/leads", second.token, businessA)).status, 404);
  assert.equal((await get("/api/leads/export", second.token, businessA)).status, 404);
});
