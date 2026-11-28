import assert from "node:assert/strict";
import fs from "node:fs/promises";
import nodeFs from "node:fs";
import path from "node:path";
import { test, before, after } from "node:test";
import { prisma } from "../src/lib/prisma";
import { startTestServer } from "./helpers/testServer";

let baseUrl: string;
let stop: () => Promise<void>;
const ts = Date.now();

before(async () => {
  ({ baseUrl, stop } = await startTestServer());
});

after(async () => {
  await stop();
});

async function signup(label: string) {
  const res = await fetch(baseUrl + "/api/auth/signup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "documents-" + label },
    body: JSON.stringify({
      email: "documents-" + label + "-" + ts + "@example.com",
      password: "TestPassword123!",
      fullName: "Document " + label,
      userType: "exhibitor",
    }),
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.ok(body.token);

  // Exhibitor business records are provisioned by the onboarding flow, not signup.
  const onboarding = await fetch(baseUrl + "/api/onboarding", {
    headers: { Authorization: "Bearer " + body.token },
  });
  assert.equal(onboarding.status, 200);

  return { token: body.token as string, userId: body.user.id as string };
}

test("document tenant isolation: another exhibitor cannot list, download, or delete documents", async () => {
  const a = await signup("owner");
  const b = await signup("other");

  const ownerBusiness = await prisma.exhibitorBusiness.findUnique({ where: { ownerId: a.userId } });
  const otherBusiness = await prisma.exhibitorBusiness.findUnique({ where: { ownerId: b.userId } });
  assert.ok(ownerBusiness);
  assert.ok(otherBusiness);
  assert.notEqual(ownerBusiness.id, otherBusiness.id);

  const document = await prisma.document.create({
    data: {
      exhibitorBusinessId: ownerBusiness.id,
      uploadedByUserId: a.userId,
      name: "tenant-secret.pdf",
      fileUrl: "local://exhibitor-documents/tenant-secret.pdf",
    },
  });

  const ownerList = await fetch(baseUrl + "/api/documents", {
    headers: { Authorization: "Bearer " + a.token },
  });
  assert.equal(ownerList.status, 200);
  assert.equal((await ownerList.json()).documents.some((item: { id: string }) => item.id === document.id), true);

  const otherList = await fetch(baseUrl + "/api/documents", {
    headers: { Authorization: "Bearer " + b.token },
  });
  assert.equal(otherList.status, 200);
  assert.equal((await otherList.json()).documents.some((item: { id: string }) => item.id === document.id), false);

  const crossDownload = await fetch(baseUrl + "/api/documents/" + document.id + "/download", {
    headers: { Authorization: "Bearer " + b.token },
  });
  assert.equal(crossDownload.status, 404);

  const crossDelete = await fetch(baseUrl + "/api/documents/" + document.id, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + b.token },
  });
  assert.equal(crossDelete.status, 404);

  const stillExists = await prisma.document.findUnique({ where: { id: document.id } });
  assert.ok(stillExists);
  assert.equal(stillExists.exhibitorBusinessId, ownerBusiness.id);

  await prisma.document.delete({ where: { id: document.id } });
});


test("multi-business document uploads require an explicit authorized target before file processing", async () => {
  const owner = await signup("multi-business");
  const firstBusiness = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  // Business ownerId is unique: use a separately provisioned business, then
  // grant the primary user an active membership to exercise multi-tenant scope.
  const secondBusinessOwner = await signup("second-business-owner");
  const secondBusiness = await prisma.exhibitorBusiness.findUniqueOrThrow({
    where: { ownerId: secondBusinessOwner.userId },
  });
  await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: secondBusiness.id,
      userId: owner.userId,
      invitedEmail: "documents-multi-business-" + ts + "@example.com",
      role: "owner",
      status: "active",
    },
  });

  const missingTarget = await fetch(baseUrl + "/api/documents", {
    method: "POST",
    headers: { Authorization: "Bearer " + owner.token },
  });
  assert.equal(missingTarget.status, 400);
  assert.match((await missingTarget.json()).error, /X-Exhibitor-Business-Id is required/);

  const uploadDir = path.join(process.cwd(), "uploads", "exhibitor-documents");
  await fs.mkdir(uploadDir, { recursive: true });
  const filesBeforeUnauthorizedUpload = new Set(await fs.readdir(uploadDir));
  const unauthorizedForm = new FormData();
  unauthorizedForm.append(
    "file",
    new Blob(["%PDF-1.7\\nunauthorized upload payload"], { type: "application/pdf" }),
    "unauthorized.pdf",
  );
  const unauthorizedTarget = await fetch(baseUrl + "/api/documents", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + owner.token,
      "X-Exhibitor-Business-Id": "not-a-business-the-user-can-manage",
    },
    body: unauthorizedForm,
  });
  assert.equal(unauthorizedTarget.status, 404);
  const filesAfterUnauthorizedUpload = new Set(await fs.readdir(uploadDir));
  assert.deepEqual(
    [...filesAfterUnauthorizedUpload].filter((name) => !filesBeforeUnauthorizedUpload.has(name)),
    [],
    "unauthorized upload must be rejected before Multer writes file bytes",
  );

  const authorizedTarget = await fetch(baseUrl + "/api/documents", {
    method: "POST",
    headers: { Authorization: "Bearer " + owner.token, "X-Exhibitor-Business-Id": secondBusiness.id },
  });
  assert.equal(authorizedTarget.status, 400, "authorized scope passes the guard and then correctly reports the missing file");
  assert.match((await authorizedTarget.json()).error, /No file uploaded/);

  assert.notEqual(firstBusiness.id, secondBusiness.id);
  await prisma.exhibitorMembership.deleteMany({ where: { exhibitorBusinessId: secondBusiness.id } });
  await prisma.exhibitorBusiness.delete({ where: { id: secondBusiness.id } });
});


test("failed document database creation removes the persisted upload", async () => {
  const owner = await signup("create-failure-cleanup");
  const uploadDir = path.join(process.cwd(), "uploads", "exhibitor-documents");
  await fs.mkdir(uploadDir, { recursive: true });
  const filesBefore = new Set(await fs.readdir(uploadDir));

  const prismaClient = prisma as unknown as {
    $transaction: typeof prisma.$transaction;
  };
  const originalTransaction = prismaClient.$transaction;
  prismaClient.$transaction = (async () => {
    throw new Error("simulated document persistence failure");
  }) as typeof prismaClient.$transaction;

  let response: Response;
  try {
    const form = new FormData();
    form.append(
      "file",
      new Blob(["%PDF-1.7\\nvalid test payload"], { type: "application/pdf" }),
      "persistence-failure.pdf",
    );
    response = await fetch(baseUrl + "/api/documents", {
      method: "POST",
      headers: { Authorization: "Bearer " + owner.token },
      body: form,
    });
  } finally {
    prismaClient.$transaction = originalTransaction;
  }

  assert.notEqual(response!.status, 201, "failed persistence must not report a successful upload");
  const filesAfter = new Set(await fs.readdir(uploadDir));
  assert.deepEqual(
    [...filesAfter].filter((name) => !filesBefore.has(name)),
    [],
    "failed document persistence must not leave an orphaned upload",
  );
});

test("exhibitor staff cannot upload, archive, or restore private business documents", async () => {
  const owner = await signup("document-rbac-owner");
  const staff = await signup("document-rbac-staff");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });

  const membership = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: staff.userId,
      invitedEmail: "documents-staff-" + ts + "@example.com",
      role: "staff",
      status: "active",
    },
  });

  const activeDocument = await prisma.document.create({
    data: {
      exhibitorBusinessId: business.id,
      uploadedByUserId: owner.userId,
      name: "staff-cannot-archive.pdf",
      fileUrl: "local://exhibitor-documents/staff-cannot-archive.pdf",
    },
  });
  const archivedDocument = await prisma.document.create({
    data: {
      exhibitorBusinessId: business.id,
      uploadedByUserId: owner.userId,
      name: "staff-cannot-restore.pdf",
      fileUrl: "local://exhibitor-documents/staff-cannot-restore.pdf",
      archivedAt: new Date(),
    },
  });

  try {
    const upload = await fetch(baseUrl + "/api/documents", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + staff.token,
        "X-Exhibitor-Business-Id": business.id,
      },
    });
    assert.equal(upload.status, 404, "staff cannot manage this selected business and must be denied before Multer processes a file");

    const archive = await fetch(baseUrl + "/api/documents/" + activeDocument.id, {
      method: "DELETE",
      headers: { Authorization: "Bearer " + staff.token, "X-Exhibitor-Business-Id": business.id },
    });
    assert.equal(archive.status, 404);

    const restore = await fetch(baseUrl + "/api/documents/" + archivedDocument.id + "/restore", {
      method: "POST",
      headers: { Authorization: "Bearer " + staff.token, "X-Exhibitor-Business-Id": business.id },
    });
    assert.equal(restore.status, 404);

    const [stillActive, stillArchived] = await Promise.all([
      prisma.document.findUniqueOrThrow({ where: { id: activeDocument.id } }),
      prisma.document.findUniqueOrThrow({ where: { id: archivedDocument.id } }),
    ]);
    assert.equal(stillActive.archivedAt, null);
    assert.ok(stillArchived.archivedAt);
  } finally {
    await prisma.document.deleteMany({ where: { id: { in: [activeDocument.id, archivedDocument.id] } } });
    await prisma.exhibitorMembership.delete({ where: { id: membership.id } });
  }
});

test("private document downloads preserve allowed MIME types and prevent content sniffing", async () => {
  const owner = await signup("mime-download");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  const uploadDir = path.join(process.cwd(), "uploads", "exhibitor-documents");
  await fs.mkdir(uploadDir, { recursive: true });

  const fixtures = [
    { filename: `mime-${ts}.pdf`, name: "invoice.pdf", contentType: "application/pdf", bytes: Buffer.from("%PDF-1.7\\nprivate invoice") },
    { filename: `mime-${ts}.png`, name: "product.png", contentType: "image/png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]) },
  ];
  const documentIds: string[] = [];

  try {
    for (const fixture of fixtures) {
      await fs.writeFile(path.join(uploadDir, fixture.filename), fixture.bytes);
      const document = await prisma.document.create({
        data: {
          exhibitorBusinessId: business.id,
          uploadedByUserId: owner.userId,
          name: fixture.name,
          fileUrl: `local://exhibitor-documents/${fixture.filename}`,
        },
      });
      documentIds.push(document.id);

      const response = await fetch(
        `${baseUrl}/api/documents/${document.id}/download?businessId=${encodeURIComponent(business.id)}`,
        { headers: { Authorization: "Bearer " + owner.token } },
      );
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), fixture.contentType);
      assert.equal(response.headers.get("x-content-type-options"), "nosniff");
      assert.match(response.headers.get("cache-control") ?? "", /private/);
      assert.match(response.headers.get("cache-control") ?? "", /no-store/);
      assert.match(response.headers.get("content-disposition") ?? "", /^attachment;/);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture.bytes);
    }
  } finally {
    await prisma.document.deleteMany({ where: { id: { in: documentIds } } });
    await Promise.all(fixtures.map((fixture) => fs.rm(path.join(uploadDir, fixture.filename), { force: true })));
  }
});

test("revoked and suspended exhibitor memberships cannot read private business documents", async () => {
  const owner = await signup("document-read-revocation-owner");
  const staff = await signup("document-read-revocation-staff");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  let membership = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: staff.userId,
      invitedEmail: "documents-read-revocation-" + ts + "@example.com",
      role: "staff",
      status: "active",
    },
  });
  const filename = `read-revocation-${ts}.pdf`;
  const uploadDir = path.join(process.cwd(), "uploads", "exhibitor-documents");
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.writeFile(path.join(uploadDir, filename), Buffer.from("%PDF-1.7\\nprivate"));
  const document = await prisma.document.create({
    data: {
      exhibitorBusinessId: business.id,
      uploadedByUserId: owner.userId,
      name: "Private agreement",
      fileUrl: `local://exhibitor-documents/${filename}`,
    },
  });
  const headers = {
    Authorization: "Bearer " + staff.token,
    "X-Exhibitor-Business-Id": business.id,
  };
  try {
    const allowed = await fetch(baseUrl + "/api/documents", { headers });
    assert.equal(allowed.status, 200);
    assert.match(allowed.headers.get("cache-control") ?? "", /no-store/);
    const allowedDownload = await fetch(
      baseUrl + "/api/documents/" + document.id + "/download?businessId=" + encodeURIComponent(business.id),
      { headers: { Authorization: headers.Authorization } },
    );
    assert.equal(allowedDownload.status, 200);

    // The current Prisma enum intentionally has only active/invited states.
    // Revocation is represented by removing the membership record.
    await prisma.exhibitorMembership.delete({ where: { id: membership.id } });
    const revokedList = await fetch(baseUrl + "/api/documents", { headers });
    assert.equal(revokedList.status, 404);
    const revokedDownload = await fetch(
      baseUrl + "/api/documents/" + document.id + "/download?businessId=" + encodeURIComponent(business.id),
      { headers: { Authorization: headers.Authorization } },
    );
    assert.equal(revokedDownload.status, 404);

    // Recreate an active membership so the next denial specifically proves
    // that business suspension blocks an otherwise-authorized member.
    membership = await prisma.exhibitorMembership.create({
      data: {
        exhibitorBusinessId: business.id,
        userId: staff.userId,
        invitedEmail: "documents-read-suspension-" + ts + "@example.com",
        role: "staff",
        status: "active",
      },
    });
    await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { suspended: true } });
    const suspendedList = await fetch(baseUrl + "/api/documents", { headers });
    assert.equal(suspendedList.status, 404);
    const suspendedDownload = await fetch(
      baseUrl + "/api/documents/" + document.id + "/download?businessId=" + encodeURIComponent(business.id),
      { headers: { Authorization: headers.Authorization } },
    );
    assert.equal(suspendedDownload.status, 404);
  } finally {
    await prisma.exhibitorBusiness.update({ where: { id: business.id }, data: { suspended: false } });
    await prisma.document.delete({ where: { id: document.id } });
    await prisma.exhibitorMembership.delete({ where: { id: membership.id } });
    await fs.rm(path.join(uploadDir, filename), { force: true });
  }
});



test("private document download holds the tenant lock until file bytes are read", async () => {
  const owner = await signup("download-lock-owner");
  const staff = await signup("download-lock-staff");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  const membership = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: staff.userId,
      invitedEmail: "documents-download-lock-" + ts + "@example.com",
      role: "staff",
      status: "active",
    },
  });
  const filename = `download-lock-${ts}.pdf`;
  const uploadDir = path.join(process.cwd(), "uploads", "exhibitor-documents");
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.writeFile(path.join(uploadDir, filename), Buffer.from("%PDF-1.7\\nprivate"));
  const document = await prisma.document.create({
    data: {
      exhibitorBusinessId: business.id,
      uploadedByUserId: owner.userId,
      name: "Private agreement",
      fileUrl: `local://exhibitor-documents/${filename}`,
    },
  });

  const originalReadFile = nodeFs.promises.readFile;
  let markReadStarted!: () => void;
  const readStarted = new Promise<void>((resolve) => { markReadStarted = resolve; });
  let releaseRead!: (bytes: Buffer) => void;
  const delayedRead = new Promise<Buffer>((resolve) => { releaseRead = resolve; });
  const mutablePromises = nodeFs.promises as unknown as { readFile: typeof nodeFs.promises.readFile };
  mutablePromises.readFile = (async (...args: Parameters<typeof nodeFs.promises.readFile>) => {
    const filePath = args[0];
    if (String(filePath).endsWith(filename)) {
      markReadStarted();
      return delayedRead;
    }
    return Reflect.apply(originalReadFile, nodeFs.promises, [filePath]) as ReturnType<typeof nodeFs.promises.readFile>;
  }) as typeof nodeFs.promises.readFile;

  try {
    const downloadPromise = fetch(
      `${baseUrl}/api/documents/${document.id}/download?businessId=${encodeURIComponent(business.id)}`,
      { headers: { Authorization: "Bearer " + staff.token } },
    );
    await readStarted;

    let revocationCommitted = false;
    const revokePromise = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "exhibitor_businesses" WHERE "id" = ${business.id} FOR UPDATE`;
      await tx.exhibitorMembership.delete({ where: { id: membership.id } });
    }).then(() => { revocationCommitted = true; });

    await new Promise((resolve) => setTimeout(resolve, 75));
    assert.equal(revocationCommitted, false, "membership revocation must wait while the authorized file read holds the tenant lock");

    releaseRead(Buffer.from("%PDF-1.7\\nprivate"));
    const response = await downloadPromise;
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "%PDF-1.7\\nprivate");
    await revokePromise;
    assert.equal(revocationCommitted, true);
  } finally {
    mutablePromises.readFile = originalReadFile;
    await prisma.document.deleteMany({ where: { id: document.id } });
    await prisma.exhibitorMembership.deleteMany({ where: { id: membership.id } });
    await fs.rm(path.join(uploadDir, filename), { force: true });
  }
});


test("private document download links do not trust the request Host header", async () => {
  const owner = await signup("host-header");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  const document = await prisma.document.create({
    data: {
      exhibitorBusinessId: business.id,
      uploadedByUserId: owner.userId,
      name: "host-header.pdf",
      fileUrl: "local://exhibitor-documents/host-header.pdf",
    },
  });

  try {
    const response = await fetch(baseUrl + "/api/documents", {
      headers: { Authorization: "Bearer " + owner.token, Host: "attacker.example" },
    });
    assert.equal(response.status, 200);
    const payload = await response.json() as { documents: Array<{ id: string; fileUrl: string }> };
    const link = payload.documents.find((item) => item.id === document.id);
    assert.ok(link);
    assert.equal(link.fileUrl, `/api/documents/${document.id}/download?businessId=${encodeURIComponent(business.id)}`);
    assert.equal(link.fileUrl.includes("attacker.example"), false);
  } finally {
    await prisma.document.delete({ where: { id: document.id } });
  }
});


test("private business document downloads are bounded per authenticated user", async () => {
  const owner = await signup("download-rate-limit");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId } });
  const filename = `download-rate-limit-${ts}.pdf`;
  const uploadDir = path.join(process.cwd(), "uploads", "exhibitor-documents");
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.writeFile(path.join(uploadDir, filename), Buffer.from("%PDF-1.7\\nprivate rate-limit fixture"));
  const document = await prisma.document.create({
    data: {
      exhibitorBusinessId: business.id,
      uploadedByUserId: owner.userId,
      name: "Rate limit fixture",
      fileUrl: `local://exhibitor-documents/${filename}`,
    },
  });

  try {
    const url = baseUrl + `/api/documents/${document.id}/download?businessId=${encodeURIComponent(business.id)}`;
    const responses = await Promise.all(Array.from({ length: 61 }, () => fetch(url, {
      headers: { Authorization: "Bearer " + owner.token },
    })));
    assert.equal(responses.filter((response) => response.status === 200).length, 60);
    assert.equal(responses.filter((response) => response.status === 429).length, 1);
    const limited = responses.find((response) => response.status === 429);
    assert.ok(limited);
    assert.deepEqual(await limited.json(), { error: "Too many private document downloads. Please try again later." });
  } finally {
    await prisma.document.delete({ where: { id: document.id } });
    await fs.rm(path.join(uploadDir, filename), { force: true });
  }
});
