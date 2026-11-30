import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";
import { login } from "./helpers/entitlementFixtures";

const CONTACT_FIELDS = ["grievanceOfficerEmail", "grievanceOfficerName", "supportAddress", "supportEmail", "supportHours", "supportPhone"] as const;
type ContactRow = Record<(typeof CONTACT_FIELDS)[number], string | null>;

let baseUrl: string;
let stop: () => Promise<void>;
let adminToken: string;
let organizerToken: string;
let original: ContactRow | null = null;

const select = Object.fromEntries(CONTACT_FIELDS.map((field) => [field, true])) as Record<(typeof CONTACT_FIELDS)[number], true>;

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  adminToken = await login(baseUrl, "platform.admin@eventpass.test");
  organizerToken = await login(baseUrl, "org1.owner@eventpass.test");
  original = await prisma.platformSettings.findUnique({ where: { id: "singleton" }, select });
});

after(async () => {
  // Put the settings row back exactly as it was.
  if (original) await prisma.platformSettings.update({ where: { id: "singleton" }, data: original });
  else await prisma.platformSettings.deleteMany({ where: { id: "singleton" } });
  await stop();
  await prisma.$disconnect();
});

const patch = (token: string | null, body: unknown) =>
  fetch(`${baseUrl}/api/platform/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
const publicContact = async () => {
  const res = await fetch(`${baseUrl}/api/public/site-contact`);
  assert.equal(res.status, 200);
  return (await res.json()) as { contact: ContactRow };
};

test("the public contact endpoint needs no login and exposes only the contact fields", async () => {
  const body = await publicContact();
  assert.deepEqual(Object.keys(body.contact).sort(), [...CONTACT_FIELDS]);
  assert.deepEqual(Object.keys(body), ["contact"], "nothing else from platform settings may leak");
});

test("only a Super Admin can change contact details (RBAC)", async () => {
  assert.equal((await patch(null, { supportPhone: "+91 99999 00000" })).status, 401);
  assert.equal((await patch(organizerToken, { supportPhone: "+91 99999 00000" })).status, 403);
  assert.equal((await patch(organizerToken, { grievanceOfficerName: "Mallory" })).status, 403);
  const now = (await publicContact()).contact;
  assert.notEqual(now.supportPhone, "+91 99999 00000", "a rejected change must not be applied");
  assert.notEqual(now.grievanceOfficerName, "Mallory");
});

test("a Super Admin can publish, update and unpublish contact details; changes are audit-logged", async () => {
  const set = await patch(adminToken, {
    supportEmail: "help@example.com",
    supportPhone: "+91 22 5555 0100",
    supportHours: "Mon–Fri, 10 AM–6 PM IST",
    supportAddress: "1 Example Road, Pune, Maharashtra 411001",
    grievanceOfficerName: "A. Officer",
    grievanceOfficerEmail: "grievance@example.com",
  });
  assert.equal(set.status, 200, await set.clone().text());
  assert.deepEqual((await publicContact()).contact, {
    supportEmail: "help@example.com",
    supportPhone: "+91 22 5555 0100",
    supportHours: "Mon–Fri, 10 AM–6 PM IST",
    supportAddress: "1 Example Road, Pune, Maharashtra 411001",
    grievanceOfficerName: "A. Officer",
    grievanceOfficerEmail: "grievance@example.com",
  });

  const audit = await prisma.auditLog.findFirst({
    where: { action: "platform.settings_updated", entityId: "singleton" },
    orderBy: { createdAt: "desc" },
  });
  assert.ok(audit, "settings changes must be audit-logged");
  const changed = (audit.metadata as { changed?: string[] }).changed ?? [];
  for (const field of ["supportPhone", "supportAddress", "grievanceOfficerName"]) assert.ok(changed.includes(field), `${field} change is audit-logged`);

  const cleared = await patch(adminToken, { supportPhone: null, supportHours: null, supportAddress: null, grievanceOfficerName: null, grievanceOfficerEmail: null });
  assert.equal(cleared.status, 200);
  const after = (await publicContact()).contact;
  for (const field of ["supportPhone", "supportHours", "supportAddress", "grievanceOfficerName", "grievanceOfficerEmail"] as const) {
    assert.equal(after[field], null, `clearing ${field} must unpublish it`);
  }
  assert.equal(after.supportEmail, "help@example.com", "unrelated fields are untouched");
});

test("invalid contact details are rejected and not stored", async () => {
  assert.equal((await patch(adminToken, { supportPhone: "call me maybe" })).status, 400);
  assert.equal((await patch(adminToken, { supportPhone: "+91 12" })).status, 400);
  assert.equal((await patch(adminToken, { supportEmail: "not-an-email" })).status, 400);
  assert.equal((await patch(adminToken, { supportHours: "x".repeat(121) })).status, 400);
  assert.equal((await patch(adminToken, { supportAddress: "x".repeat(301) })).status, 400);
  assert.equal((await patch(adminToken, { grievanceOfficerEmail: "nope" })).status, 400);
  assert.equal((await patch(adminToken, { grievanceOfficerName: "x".repeat(121) })).status, 400);
  assert.equal((await publicContact()).contact.supportPhone, null);
});

test("no placeholder phone, address or officer is seeded into the settings row", async () => {
  const row = JSON.stringify((await prisma.platformSettings.findUnique({ where: { id: "singleton" } })) ?? {});
  for (const placeholder of ["800-123-4567", "123 Tech Park", "Rahul Sharma"]) {
    assert.ok(!row.includes(placeholder), `${placeholder} must not be stored`);
  }
});
