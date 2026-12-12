import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { deleteStoredFile } from "../src/lib/storage";
import { isValidGstin, gstinCheckChar, panFromGstin } from "../src/lib/gstin";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
let token: string;
let userId: string;
let businessId: string;
const ts = Date.now();
const uploadedRefs: string[] = [];
const uploadedDocIds: string[] = [];

// A structurally valid GSTIN with a correct check character, and its embedded PAN.
const VALID_GSTIN = "07AAGFF2194N1Z1";
const VALID_GSTIN_PAN = "AAGFF2194N";
const BAD_CHECK_GSTIN = "07AAGFF2194N1Z2";

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": `gst-optional-${ts}` },
    body: JSON.stringify({
      email: `gst-optional-${ts}@example.com`,
      password: "TestPassword123!",
      fullName: "GST Optional",
      userType: "exhibitor",
      companyName: "No GST Traders",
      phone: "+91 98765 43210",
    }),
  });
  assert.equal(signup.status, 201);
  const body = (await signup.json()) as { token: string; user: { id: string } };
  token = body.token;
  userId = body.user.id;
  businessId = (await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: userId } })).id;
});

after(async () => {
  for (const ref of uploadedRefs) await deleteStoredFile(ref).catch(() => undefined);
  if (uploadedDocIds.length) await prisma.document.deleteMany({ where: { id: { in: uploadedDocIds } } });
  await prisma.exhibitorBusiness.deleteMany({ where: { id: businessId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await stop();
  await prisma.$disconnect();
});

function put(body: Record<string, unknown>) {
  return fetch(`${baseUrl}/api/business`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
}
async function upload(category: string, name: string) {
  const form = new FormData();
  form.append("file", new Blob(["%PDF-1.7\nGST optional test"], { type: "application/pdf" }), name);
  form.append("name", name);
  form.append("category", category);
  const response = await fetch(`${baseUrl}/api/documents`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
  assert.equal(response.status, 201, await response.clone().text());
  const { document } = (await response.json()) as { document: { id: string } };
  const row = await prisma.document.findUniqueOrThrow({ where: { id: document.id } });
  uploadedRefs.push(row.fileUrl);
  uploadedDocIds.push(document.id);
  return document.id;
}
function submit() {
  return fetch(`${baseUrl}/api/documents/kyc/submit`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}" });
}

test("GSTIN checksum helper accepts real GSTINs and rejects a wrong check character", () => {
  assert.equal(isValidGstin(VALID_GSTIN), true);
  assert.equal(isValidGstin("29AAACH7409R1ZX"), true);
  assert.equal(isValidGstin(BAD_CHECK_GSTIN), false);
  assert.equal(isValidGstin("not-a-gstin"), false);
  assert.equal(isValidGstin(VALID_GSTIN.toLowerCase()), true, "case-insensitive");
  assert.equal(gstinCheckChar(VALID_GSTIN.slice(0, 14)), "1");
  assert.equal(panFromGstin(VALID_GSTIN), VALID_GSTIN_PAN);
});

test("GSTIN is optional: a business can save its profile with no GST at all", async () => {
  const none = await put({ companyName: "No GST Traders", pan: "ABCDE1234F" });
  assert.equal(none.status, 200, await none.clone().text());
  const cleared = await put({ gst: "", pan: "ABCDE1234F" });
  assert.equal(cleared.status, 200, "an empty GSTIN must be accepted");
});

test("a provided GSTIN is validated: wrong check character is rejected, correct one saved", async () => {
  const bad = await put({ gst: BAD_CHECK_GSTIN });
  assert.equal(bad.status, 400);
  assert.match(((await bad.json()) as { error: string }).error, /Invalid GSTIN/i);

  const malformed = await put({ gst: "ABC" });
  assert.equal(malformed.status, 400);

  const good = await put({ gst: VALID_GSTIN, pan: VALID_GSTIN_PAN });
  assert.equal(good.status, 200, await good.clone().text());
  assert.equal((await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: businessId } })).gst, VALID_GSTIN);
});

test("a GSTIN whose embedded PAN differs from the PAN entered is rejected", async () => {
  const mismatch = await put({ gst: VALID_GSTIN, pan: "ABCDE1234F" });
  assert.equal(mismatch.status, 400);
  assert.match(((await mismatch.json()) as { error: string }).error, /PAN/i);
});

test("KYC submission requires PAN and business registration — GST alone is not enough", async () => {
  await put({ gst: "", pan: "ABCDE1234F", registrationNumber: "U74999DL2020PTC123456" });
  await upload("gst_certificate", "gst.pdf");
  const gstOnly = await submit();
  assert.equal(gstOnly.status, 400);
  const message = ((await gstOnly.json()) as { error: string }).error;
  assert.match(message, /PAN card/);
  assert.match(message, /business registration/);
  assert.match(message, /GST certificate is optional/i);

  await upload("pan_card", "pan.pdf");
  const noRegistration = await submit();
  assert.equal(noRegistration.status, 400);
  assert.match(((await noRegistration.json()) as { error: string }).error, /business registration/);
  assert.equal((await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: businessId } })).kycWorkflowStatus, "pending");
});

test("an exhibitor with NO GST can still submit KYC once PAN and registration are uploaded", async () => {
  // Remove the optional GST document: the application must stand without it.
  const gstDoc = await prisma.document.findFirstOrThrow({ where: { exhibitorBusinessId: businessId, category: "gst_certificate" } });
  const archive = await fetch(`${baseUrl}/api/documents/${gstDoc.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  assert.equal(archive.status, 204);

  await upload("business_registration", "registration.pdf");
  const response = await submit();
  assert.equal(response.status, 200, await response.clone().text());
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: businessId } });
  assert.equal(business.kycWorkflowStatus, "submitted");
  assert.equal(business.gst ?? "", "", "no GST was required or stored");
  const submitted = await prisma.document.findMany({ where: { exhibitorBusinessId: businessId, archivedAt: null, reviewStatus: "pending_review" } });
  assert.deepEqual(submitted.map((d) => d.category).sort(), ["business_registration", "pan_card"]);
});
