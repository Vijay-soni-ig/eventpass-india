import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { applyAsExhibitor, bootstrapOrganizer, cleanupOrganizers } from "./helpers/entitlementFixtures";
import { signupUser } from "./helpers/phase21bFixtures";

/** My expo record: only the visitor's own, private photos, and "delete everything" means everything. */

let baseUrl: string;
let stop: () => Promise<void>;
const organizerIds: string[] = [];
const visitorIds: string[] = [];
const ts = Date.now();
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

before(async () => { ({ baseUrl, stop } = await startTestServer()); });
after(async () => {
  await prisma.user.deleteMany({ where: { id: { in: visitorIds } } });
  await cleanupOrganizers(organizerIds);
  await stop();
  await prisma.$disconnect();
});

const send = (token: string, method: string, path: string, body?: unknown) => fetch(`${baseUrl}/api${path}`, {
  method,
  headers: { Authorization: `Bearer ${token}`, ...(body === undefined || body instanceof FormData ? {} : { "Content-Type": "application/json" }) },
  body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
});
async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await send(token, method, path, body);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const photo = (bytes = PNG, type = "image/png", field = "photo") => { const form = new FormData(); form.append(field, new Blob([new Uint8Array(bytes)], { type }), "p"); return form; };

async function setUp(label: string) {
  const organizer = await bootstrapOrganizer(baseUrl, `rec-${label}`, ts);
  organizerIds.push(organizer.organizerId);
  const { eventId } = await prisma.exhibition.findUniqueOrThrow({ where: { id: organizer.firstExhibitionId } });
  const stalls = [];
  for (let i = 0; i < 2; i += 1) {
    const person = await applyAsExhibitor(baseUrl, organizer.firstExhibitionId, `rec-${label}-${i}`, ts);
    const row = await prisma.exhibitionExhibitor.update({ where: { id: person.participationId }, data: { status: "confirmed" } });
    stalls.push({ token: person.token, id: row.exhibitorBusinessId });
  }
  const visitors = [];
  for (const who of ["a", "b"]) {
    const visitor = await signupUser(baseUrl, `rec-${label}-${who}-${ts}@test.local`, "Visitor");
    visitorIds.push(visitor.userId);
    visitors.push(visitor);
  }
  await prisma.eventRegistration.create({ data: { eventId: eventId!, userId: visitors[0].userId, fullName: "Visitor", email: `rec-${label}-a-${ts}@test.local`, consentAccepted: true, status: "CONFIRMED" } });
  return { eventId: eventId!, stalls, visitor: visitors[0], stranger: visitors[1] };
}

test("stalls, notes and photos are kept, and only for their owner", async () => {
  const { eventId, stalls, visitor, stranger } = await setUp("own");
  const record = `/my-expo/${eventId}`;
  assert.equal((await call(stranger.token, "GET", record)).status, 404);
  const empty = (await call(visitor.token, "GET", record)).body;
  assert.deepEqual([empty.stalls.length, empty.others.length], [0, 2]);

  const stall = `${record}/stalls/${stalls[0].id}`;
  assert.equal((await call(visitor.token, "PUT", stall, { note: "Ask for the blue one" })).status, 200);
  assert.equal((await call(stranger.token, "PUT", stall, { note: "x" })).status, 404);
  assert.equal((await call(visitor.token, "PUT", `${record}/stalls/${randomUUID()}`, {})).status, 404);
  assert.equal((await call(visitor.token, "POST", `${stall}/photos`, photo(Buffer.from("<script>"), "image/png"))).status, 400);
  const many = await Promise.all(Array.from({ length: 8 }, () => call(visitor.token, "POST", `${stall}/photos`, photo())));
  assert.equal(many.filter((res) => res.status === 201).length, 6, "six photos at most, also when sent at once");

  const seen = (await call(visitor.token, "GET", record)).body.stalls[0];
  assert.deepEqual([seen.note, seen.photos.length], ["Ask for the blue one", 6]);
  const own = await send(visitor.token, "GET", `/my-expo/photos/${seen.photos[0]}`);
  assert.equal(own.headers.get("content-type"), "image/png");
  assert.equal((await send(stranger.token, "GET", `/my-expo/photos/${seen.photos[0]}`)).status, 404);
  assert.equal((await call(stranger.token, "DELETE", `/my-expo/photos/${seen.photos[0]}`)).status, 404);
  const file = (await prisma.expoRecordPhoto.findUniqueOrThrow({ where: { id: seen.photos[0] } })).fileRef.split("/").pop();
  assert.equal((await fetch(`${baseUrl}/uploads/expo-record-photos/${file}`)).status, 404, "no public address");
  assert.equal((await call(visitor.token, "DELETE", `/my-expo/photos/${seen.photos[0]}`)).status, 204);
  await assert.rejects(import("node:fs/promises").then((fs) => fs.stat(`uploads/expo-record-photos/${file}`)), "the file is gone too");
});

test("orders and scans fill it in, and deleting it all keeps it empty until the next visit", async () => {
  const { eventId, stalls, visitor } = await setUp("auto");
  const record = `/my-expo/${eventId}`;
  const lead = () => prisma.eventLead.create({ data: { eventId, exhibitorBusinessId: stalls[0].id, visitorUserId: visitor.userId, visitorName: "Visitor", source: "MANUAL" } });
  await lead();
  const shop = await prisma.stallShop.create({ data: { eventId, exhibitorBusinessId: stalls[1].id, token: randomUUID() } });
  await prisma.stallOrder.create({ data: { shopId: shop.id, number: 1, requestKey: randomUUID(), userId: visitor.userId, customerName: "V", lines: [], total: 250, upiId: "a@bank", payeeName: "A", status: "PAID" } });
  await call(visitor.token, "PUT", `${record}/stalls/${stalls[1].id}`, { note: "Bought a mug" });
  await call(visitor.token, "POST", `${record}/stalls/${stalls[1].id}/photos`, photo());
  const full = (await call(visitor.token, "GET", record)).body.stalls;
  assert.equal(full.find((row: { businessId: string }) => row.businessId === stalls[0].id).scanned, true);
  assert.deepEqual(full.find((row: { businessId: string }) => row.businessId === stalls[1].id).orders.map((order: { total: number }) => order.total), [250]);

  assert.equal((await call(visitor.token, "DELETE", record)).status, 204);
  assert.deepEqual((await call(visitor.token, "GET", record)).body.stalls, []);
  assert.equal(await prisma.expoRecordPhoto.count({ where: { stall: { userId: visitor.userId } } }), 0);
  assert.equal(await prisma.expoRecordStall.count({ where: { userId: visitor.userId, note: { not: null } } }), 0);
  await lead();
  const again = (await call(visitor.token, "GET", record)).body.stalls;
  assert.deepEqual(again.map((row: { businessId: string }) => row.businessId), [stalls[0].id], "a new visit shows again");
});

test("an exhibitor's brochure is a PDF, replaced and removed by its own managers", async () => {
  const { eventId, stalls, visitor } = await setUp("pdf");
  const pdf = Buffer.from("%PDF-1.4\n%%EOF");
  assert.equal((await call(stalls[0].token, "POST", "/business/brochure", photo(PNG, "image/png", "brochure"))).status, 400);
  const saved = await call(stalls[0].token, "POST", "/business/brochure", photo(pdf, "application/pdf", "brochure"));
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await call(visitor.token, "PUT", `/my-expo/${eventId}/stalls/${stalls[0].id}`, {});
  assert.equal((await call(visitor.token, "GET", `/my-expo/${eventId}`)).body.stalls[0].brochureUrl, saved.body.business.brochureUrl);
  assert.equal((await call(visitor.token, "DELETE", "/business/brochure")).status, 403);
  assert.equal((await call(stalls[0].token, "DELETE", "/business/brochure")).body.business.brochureUrl, null);
});
