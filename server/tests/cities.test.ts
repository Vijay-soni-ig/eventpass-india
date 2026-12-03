import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();
const createdUserIds: string[] = [];
const createdCityIds: string[] = [];

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});
after(async () => {
  if (createdCityIds.length) await prisma.city.deleteMany({ where: { id: { in: createdCityIds } } });
  if (createdUserIds.length) await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await stop();
});

async function signup(label: string, admin: boolean) {
  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `city-${label}-${ts}@example.com`, password: "TestPassword123!", fullName: `City ${label}`, userType: "visitor" }),
  }).then((r) => r.json());
  createdUserIds.push(signupRes.user.id);
  if (admin) await prisma.user.update({ where: { id: signupRes.user.id }, data: { platformRole: "super_admin" } });
  return { token: signupRes.token as string, userId: signupRes.user.id as string };
}

const auth = (token: string) => ({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });

test("starter migration seeds cities and the public endpoint lists only active ones", async () => {
  const res = await fetch(`${baseUrl}/api/public/cities`);
  assert.equal(res.status, 200);
  const { cities } = await res.json() as { cities: { slug: string; imageUrl: string | null; aliases: string[] }[] };
  const mumbai = cities.find((c) => c.slug === "mumbai");
  assert.ok(mumbai?.imageUrl?.startsWith("/cities/"));
  assert.ok(cities.find((c) => c.slug === "bengaluru")?.aliases.includes("bangalore"));
});

test("city admin API: non-admin is rejected, admin can create, update, archive and the public list follows", async () => {
  const visitor = await signup("visitor", false);
  const denied = await fetch(`${baseUrl}/api/platform/cities`, { headers: auth(visitor.token) });
  assert.equal(denied.status, 403);
  const deniedCreate = await fetch(`${baseUrl}/api/platform/cities`, { method: "POST", headers: auth(visitor.token), body: JSON.stringify({ name: "Nope" }) });
  assert.equal(deniedCreate.status, 403);

  const admin = await signup("admin", true);
  const name = `Testville ${ts}`;
  const create = await fetch(`${baseUrl}/api/platform/cities`, { method: "POST", headers: auth(admin.token), body: JSON.stringify({ name, aliases: ["Test-Town", "test-town"] }) });
  assert.equal(create.status, 201);
  const { city } = await create.json() as { city: { id: string; slug: string; aliases: string[]; imageUrl: string | null } };
  createdCityIds.push(city.id);
  assert.equal(city.imageUrl, null);
  assert.deepEqual(city.aliases, ["test-town"], "aliases are lowercased and de-duplicated");

  const dup = await fetch(`${baseUrl}/api/platform/cities`, { method: "POST", headers: auth(admin.token), body: JSON.stringify({ name, slug: city.slug }) });
  assert.equal(dup.status, 409);

  const bad = await fetch(`${baseUrl}/api/platform/cities/${city.id}`, { method: "PATCH", headers: auth(admin.token), body: JSON.stringify({ imageSourceUrl: "not-a-url" }) });
  assert.equal(bad.status, 400);

  const patch = await fetch(`${baseUrl}/api/platform/cities/${city.id}`, { method: "PATCH", headers: auth(admin.token), body: JSON.stringify({ state: "Testland", featured: true }) });
  assert.equal(patch.status, 200);

  const publicBefore = await fetch(`${baseUrl}/api/public/cities`).then((r) => r.json()) as { cities: { slug: string }[] };
  assert.ok(publicBefore.cities.some((c) => c.slug === city.slug));

  const archive = await fetch(`${baseUrl}/api/platform/cities/${city.id}`, { method: "DELETE", headers: auth(admin.token) });
  assert.equal(archive.status, 204);
  const row = await prisma.city.findUnique({ where: { id: city.id } });
  assert.equal(row?.active, false, "archive keeps the row");
  const publicAfter = await fetch(`${baseUrl}/api/public/cities`).then((r) => r.json()) as { cities: { slug: string }[] };
  assert.ok(!publicAfter.cities.some((c) => c.slug === city.slug));

  const restore = await fetch(`${baseUrl}/api/platform/cities/${city.id}`, { method: "PATCH", headers: auth(admin.token), body: JSON.stringify({ active: true }) });
  assert.equal(restore.status, 200);

  const audits = await prisma.auditLog.findMany({ where: { entityType: "City", entityId: city.id }, select: { action: true } });
  assert.deepEqual(audits.map((a) => a.action).sort(), ["city.archived", "city.created", "city.updated", "city.updated"]);
});

test("city image upload requires alt text and an image file", async () => {
  const admin = await signup("upload", true);
  const created = await fetch(`${baseUrl}/api/platform/cities`, { method: "POST", headers: auth(admin.token), body: JSON.stringify({ name: `Uploadville ${ts}` }) }).then((r) => r.json()) as { city: { id: string } };
  createdCityIds.push(created.city.id);
  // 1x1 PNG
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

  const noAlt = new FormData();
  noAlt.append("image", new Blob([png], { type: "image/png" }), "x.png");
  const r1 = await fetch(`${baseUrl}/api/platform/cities/${created.city.id}/image`, { method: "POST", headers: { Authorization: `Bearer ${admin.token}` }, body: noAlt });
  assert.equal(r1.status, 400);

  const ok = new FormData();
  ok.append("image", new Blob([png], { type: "image/png" }), "x.png");
  ok.append("imageAlt", "A landmark in Uploadville");
  ok.append("imageCredit", "Test Photographer");
  const r2 = await fetch(`${baseUrl}/api/platform/cities/${created.city.id}/image`, { method: "POST", headers: { Authorization: `Bearer ${admin.token}` }, body: ok });
  assert.equal(r2.status, 200);
  const { city } = await r2.json() as { city: { imageUrl: string; imageAlt: string; imageCredit: string } };
  assert.ok(city.imageUrl);
  assert.equal(city.imageAlt, "A landmark in Uploadville");
});
