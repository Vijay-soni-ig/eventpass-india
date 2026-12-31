import assert from "node:assert/strict";
import fs from "node:fs/promises";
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
    headers: { "Content-Type": "application/json", "X-Test-Rate-Limit-Key": "bank-tax-" + label },
    body: JSON.stringify({
      email: "bank-tax-" + label + "-" + ts + "@example.com",
      password: "TestPassword123!",
      fullName: "Bank Tax " + label,
      userType: "exhibitor",
    }),
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.ok(body.token);

  const onboarding = await fetch(baseUrl + "/api/onboarding", {
    headers: { Authorization: "Bearer " + body.token },
  });
  assert.equal(onboarding.status, 200);

  return { token: body.token as string, userId: body.user.id as string };
}

test("exhibitor staff cannot read bank, tax, or KYC details through the business API", async () => {
  const owner = await signup("owner");
  const staff = await signup("staff");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({
    where: { ownerId: owner.userId },
  });

  const sensitiveValues = {
    bankAccountName: "ExhibitTix Test Account",
    bankAccountNumber: "123456789012",
    bankIfsc: "HDFC0001234",
    gst: "24ABCDE1234F1Z6",
    pan: "ABCDE1234F",
    taxCategory: "registered",
    invoicePreference: "company",
    bankVerified: true,
    kycStatus: "verified" as const,
  };

  await prisma.exhibitorBusiness.update({
    where: { id: business.id },
    data: sensitiveValues,
  });

  const membership = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: staff.userId,
      invitedEmail: "bank-tax-staff-" + ts + "@example.com",
      role: "staff",
      status: "active",
    },
  });

  try {
    const ownerResponse = await fetch(baseUrl + "/api/business", {
      headers: {
        Authorization: "Bearer " + owner.token,
        "X-Exhibitor-Business-Id": business.id,
      },
    });
    assert.equal(ownerResponse.status, 200);
    const ownerBusiness = (await ownerResponse.json()).business;
    for (const [field, value] of Object.entries(sensitiveValues)) {
      assert.equal(ownerBusiness[field], value, `owner should retain access to ${field}`);
    }

    const staffResponse = await fetch(baseUrl + "/api/business", {
      headers: {
        Authorization: "Bearer " + staff.token,
        "X-Exhibitor-Business-Id": business.id,
      },
    });
    assert.equal(staffResponse.status, 200);
    const staffBusiness = (await staffResponse.json()).business;
    for (const field of Object.keys(sensitiveValues)) {
      assert.equal(staffBusiness[field], null, `staff must not receive ${field}`);
    }

    const staffWrite = await fetch(baseUrl + "/api/business", {
      method: "PUT",
      headers: {
        Authorization: "Bearer " + staff.token,
        "Content-Type": "application/json",
        "X-Exhibitor-Business-Id": business.id,
      },
      body: JSON.stringify({ bankAccountNumber: "999999999999" }),
    });
    assert.ok(
      staffWrite.status === 403 || staffWrite.status === 404,
      "staff writes must be denied; the API may conceal inaccessible business resources with 404",
    );
    const unchangedBusiness = await prisma.exhibitorBusiness.findUniqueOrThrow({
      where: { id: business.id },
      select: { bankAccountNumber: true },
    });
    assert.equal(
      unchangedBusiness.bankAccountNumber,
      sensitiveValues.bankAccountNumber,
      "denied staff write must not alter bank details",
    );
  } finally {
    await prisma.exhibitorMembership.delete({ where: { id: membership.id } });
  }
});


test("business profile read revalidates membership after authorization preflight", async () => {
  const owner = await signup("read-race-owner");
  const staff = await signup("read-race-staff");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({
    where: { ownerId: owner.userId },
  });
  const membership = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: staff.userId,
      invitedEmail: "bank-tax-read-race-" + ts + "@example.com",
      role: "staff",
      status: "active",
    },
  });

  const client = prisma as unknown as { $transaction: typeof prisma.$transaction };
  const originalTransaction = client.$transaction;
  try {
    client.$transaction = (async (...args: unknown[]) => {
      // Simulate revocation after the route's permission preflight but before
      // it starts the locked transaction that reads the private profile.
      await prisma.exhibitorMembership.delete({ where: { id: membership.id } });
      return (originalTransaction as (...inner: unknown[]) => Promise<unknown>).apply(prisma, args);
    }) as typeof client.$transaction;

    const response = await fetch(baseUrl + "/api/business", {
      headers: {
        Authorization: "Bearer " + staff.token,
        "X-Exhibitor-Business-Id": business.id,
      },
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { business: unknown };
    assert.equal(body.business, null, "revoked membership must not receive business profile data");
  } finally {
    client.$transaction = originalTransaction;
    await prisma.exhibitorMembership.deleteMany({
      where: { userId: { in: [owner.userId, staff.userId] } },
    });
    await prisma.exhibitorBusiness.deleteMany({
      where: { ownerId: { in: [owner.userId, staff.userId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [owner.userId, staff.userId] } },
    });
  }
});

test("business profile PUT revalidates manage permission after authorization preflight", async () => {
  const owner = await signup("put-race-owner");
  const admin = await signup("put-race-admin");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({
    where: { ownerId: owner.userId },
  });
  await prisma.exhibitorBusiness.update({
    where: { id: business.id },
    data: { companyName: "Before role downgrade" },
  });
  const membership = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: admin.userId,
      invitedEmail: "bank-tax-put-race-" + ts + "@example.com",
      role: "admin",
      status: "active",
    },
  });

  const client = prisma as unknown as { $transaction: typeof prisma.$transaction };
  const originalTransaction = client.$transaction;
  let downgraded = false;
  try {
    client.$transaction = (async (...args: unknown[]) => {
      if (!downgraded) {
        // Complete the role downgrade after the route's manage preflight but
        // immediately before updateBusinessForManager starts its locked write.
        downgraded = true;
        await prisma.exhibitorMembership.update({
          where: { id: membership.id },
          data: { role: "staff" },
        });
      }
      return (originalTransaction as (...inner: unknown[]) => Promise<unknown>).apply(prisma, args);
    }) as typeof client.$transaction;

    const response = await fetch(baseUrl + "/api/business", {
      method: "PUT",
      headers: {
        Authorization: "Bearer " + admin.token,
        "Content-Type": "application/json",
        "X-Exhibitor-Business-Id": business.id,
      },
      body: JSON.stringify({ companyName: "Must not persist after downgrade" }),
    });
    assert.equal(downgraded, true, "the test must reach the post-preflight locked-write boundary");
    assert.equal(response.status, 403, await response.clone().text());
    assert.equal(
      (await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: business.id } })).companyName,
      "Before role downgrade",
      "the profile must remain unchanged after manage permission is downgraded",
    );
  } finally {
    client.$transaction = originalTransaction;
    await prisma.exhibitorMembership.deleteMany({
      where: { userId: { in: [owner.userId, admin.userId] } },
    });
    await prisma.exhibitorBusiness.deleteMany({
      where: { ownerId: { in: [owner.userId, admin.userId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [owner.userId, admin.userId] } },
    });
  }
});

test("business logo upload revalidates manage permission after preflight and removes the rejected object", async () => {
  const owner = await signup("logo-race-owner");
  const admin = await signup("logo-race-admin");
  const business = await prisma.exhibitorBusiness.findUniqueOrThrow({
    where: { ownerId: owner.userId },
  });
  await prisma.exhibitorBusiness.update({
    where: { id: business.id },
    data: { logoUrl: "https://example.test/previous-logo.png" },
  });
  const membership = await prisma.exhibitorMembership.create({
    data: {
      exhibitorBusinessId: business.id,
      userId: admin.userId,
      invitedEmail: "bank-tax-logo-race-" + ts + "@example.com",
      role: "admin",
      status: "active",
    },
  });

  const uploadDir = path.join(process.cwd(), "uploads", "business-logos");
  await fs.mkdir(uploadDir, { recursive: true });
  const filesBefore = new Set(await fs.readdir(uploadDir));
  const client = prisma as unknown as { $transaction: typeof prisma.$transaction };
  const originalTransaction = client.$transaction;
  let downgraded = false;
  try {
    client.$transaction = (async (...args: unknown[]) => {
      if (!downgraded) {
        // The upload preflight has succeeded and Multer has stored the object.
        // Downgrade before the route's locked database persistence.
        downgraded = true;
        await prisma.exhibitorMembership.update({
          where: { id: membership.id },
          data: { role: "staff" },
        });
      }
      return (originalTransaction as (...inner: unknown[]) => Promise<unknown>).apply(prisma, args);
    }) as typeof client.$transaction;

    const png = new Blob([Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
      0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
      0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
      0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
      0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
      0x42, 0x60, 0x82,
    ])], { type: "image/png" });
    const form = new FormData();
    form.append("logo", png, "business-logo.png");
    const response = await fetch(baseUrl + "/api/business/logo", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + admin.token,
        "X-Exhibitor-Business-Id": business.id,
      },
      body: form,
    });

    assert.equal(downgraded, true, "the test must reach the post-upload locked-write boundary");
    assert.equal(response.status, 403, await response.clone().text());
    const filesAfter = new Set(await fs.readdir(uploadDir));
    assert.deepEqual(
      [...filesAfter].filter((name) => !filesBefore.has(name)),
      [],
      "a role-downgraded upload must not leave an orphaned object",
    );
    assert.equal(
      (await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id: business.id } })).logoUrl,
      "https://example.test/previous-logo.png",
      "a denied upload must not replace the existing logo",
    );
  } finally {
    client.$transaction = originalTransaction;
    for (const name of await fs.readdir(uploadDir)) {
      if (!filesBefore.has(name)) {
        await fs.rm(path.join(uploadDir, name), { force: true });
      }
    }
    await prisma.exhibitorMembership.deleteMany({
      where: { userId: { in: [owner.userId, admin.userId] } },
    });
    await prisma.exhibitorBusiness.deleteMany({
      where: { ownerId: { in: [owner.userId, admin.userId] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [owner.userId, admin.userId] } },
    });
  }
});

test("changed bank details lose their Verified mark, the same details sent again keep it", async () => {
  const owner = await signup("reverify");
  const { id } = await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { ownerId: owner.userId }, select: { id: true } });
  const bank = { bankAccountName: "Checked Holder", bankAccountNumber: "123456789012", bankIfsc: "HDFC0001234" };
  await prisma.exhibitorBusiness.update({ where: { id }, data: { ...bank, bankVerified: true } });
  const save = async (body: object) => {
    const res = await fetch(baseUrl + "/api/business", {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + owner.token },
      body: JSON.stringify(body),
    });
    assert.equal(res.status, 200);
    return (await prisma.exhibitorBusiness.findUniqueOrThrow({ where: { id }, select: { bankVerified: true } })).bankVerified;
  };

  assert.equal(await save(bank), true);
  assert.equal(await save({ bankAccountNumber: "999999999999" }), false);
});
