import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, approveParticipation, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const ts = Date.now();

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => {
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

type Listed = { id: string; companyName: string };
const list = async (query = "") => (await (await fetch(`${baseUrl}/api/public/exhibitor-directory${query}`)).json()) as { businesses: Listed[]; total: number };

test("exhibitor directory: opt-in, verified only, brand fields only, upcoming events", async () => {
  const org = await bootstrapOrganizer(baseUrl, "dir-org", ts);
  organizerIds.push(org.organizerId);
  const exhibition = await prisma.exhibition.findUniqueOrThrow({ where: { id: org.firstExhibitionId }, select: { eventId: true } });
  await prisma.event.update({ where: { id: exhibition.eventId! }, data: { status: "PUBLISHED", visibility: "public", archivedAt: null, endDate: new Date(Date.now() + 20 * 86_400_000) } });
  const ex = await applyAsExhibitor(baseUrl, org.firstExhibitionId, "dir-ex", ts);
  assert.equal((await approveParticipation(baseUrl, org.token, org.firstExhibitionId, ex.participationId)).status, 200);
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: ex.userId } });
  await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { gst: "27AAPFU0939F1ZV", pan: "AAPFU0939F", address: "Secret street 1", bankAccountNumber: "123456789012" } });
  const auth = { Authorization: `Bearer ${ex.token}` };

  // Off by default, even for a verified business.
  await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { kycWorkflowStatus: "verified" } });
  assert.ok(!(await list()).businesses.some((b) => b.id === business.id), "not listed until the owner opts in");

  // The owner opts in; the line and city are validated.
  assert.equal((await fetch(`${baseUrl}/api/business`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ directoryListed: true, directoryTagline: "x".repeat(161) }) })).status, 400);
  const saved = await fetch(`${baseUrl}/api/business`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ directoryListed: true, directoryTagline: "Handmade furniture", directoryCity: "Ahmedabad" }) });
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));

  // What they exhibit is saved tidied, refused when too long, cleared when empty, and searchable.
  const saveProducts = (products: string) => fetch(`${baseUrl}/api/business`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ products }) });
  const tooMany = await saveProducts("a,b,c,d,e,f,g,h,i");
  assert.equal(tooMany.status, 400);
  assert.equal(((await tooMany.json()) as { error: string }).error, "List up to 8 products");
  const products = async (res: Response) => ((await res.json()) as { business: { products: string | null } }).business.products;
  assert.equal(await products(await saveProducts("")), null);
  assert.equal(await products(await saveProducts(" Oak tables,, oak TABLES , Chairs")), "Oak tables, Chairs");
  assert.ok((await list("?q=oak%20tab")).businesses.some((b) => b.id === business.id), "found by product");

  const found = (await list(`?q=${encodeURIComponent("dir-ex")}`)).businesses;
  assert.equal(found.length, 1, "found by name");
  const raw = JSON.stringify(found[0]);
  for (const secret of ["27AAPFU0939F1ZV", "AAPFU0939F", "Secret street", "123456789012", "ownerId", "bank", "gst", "pan\""]) assert.ok(!raw.includes(secret), `public entry must not contain ${secret}`);
  assert.equal((await list("?city=ahmedabad")).businesses.some((b) => b.id === business.id), true, "city filter ignores case");
  assert.equal((await list("?city=Surat")).businesses.some((b) => b.id === business.id), false);
  assert.equal((await fetch(`${baseUrl}/api/public/exhibitor-directory?limit=1000`)).status, 400);

  // Approved but nothing paid: that is between them and the organizer, so it is not on the page yet.
  const early = (await (await fetch(`${baseUrl}/api/public/exhibitor-directory/${business.id}`)).json()) as { events: unknown[] };
  assert.equal(early.events.length, 0, "only confirmed places are public");
  await prisma.exhibitionExhibitor.update({ where: { id: ex.participationId }, data: { status: "confirmed", confirmedAt: new Date() } });

  const detail = (await (await fetch(`${baseUrl}/api/public/exhibitor-directory/${business.id}`)).json()) as { business: Listed; events: Array<{ id: string }> };
  assert.equal(detail.business.id, business.id);
  assert.ok(detail.events.some((e) => e.id === exhibition.eventId), "shows the upcoming event they are in");
  assert.ok(!JSON.stringify(detail).includes("Secret street"));

  // A finished expo moves to the past ones; on its last day it is still on.
  type Page = { events: Array<{ id: string }>; pastEvents: Array<{ id: string }> };
  const read = async () => (await (await fetch(`${baseUrl}/api/public/exhibitor-directory/${business.id}`)).json()) as Page;
  const today = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date())}T00:00:00.000Z`);
  await prisma.event.update({ where: { id: exhibition.eventId! }, data: { startDate: today, endDate: today } });
  assert.equal((await read()).events.length, 1, "still on during the last day");
  const before2 = new Date(today.getTime() - 86_400_000);
  await prisma.event.update({ where: { id: exhibition.eventId! }, data: { startDate: before2, endDate: before2 } });
  const done = await read();
  assert.deepEqual([done.events.length, done.pastEvents.length], [0, 1]);

  // An event that is no longer public drops off their page.
  await prisma.event.update({ where: { id: exhibition.eventId! }, data: { visibility: "private" } });
  assert.equal(((await (await fetch(`${baseUrl}/api/public/exhibitor-directory/${business.id}`)).json()) as { pastEvents: unknown[] }).pastEvents.length, 0);

  // Not verified, suspended or opted out: gone.
  await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { kycWorkflowStatus: "under_review" } });
  assert.equal((await fetch(`${baseUrl}/api/public/exhibitor-directory/${business.id}`)).status, 404);
  await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { kycWorkflowStatus: "verified", suspended: true } });
  assert.ok(!(await list()).businesses.some((b) => b.id === business.id));
  await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { suspended: false } });
  await fetch(`${baseUrl}/api/business`, { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ directoryListed: false }) });
  assert.equal((await fetch(`${baseUrl}/api/public/exhibitor-directory/${business.id}`)).status, 404, "opting out removes it");
});
