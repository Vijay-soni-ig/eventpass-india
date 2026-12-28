import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import path from "node:path";
import { after, before, test } from "node:test";
import { prisma } from "../src/lib/prisma";

const ts = Date.now();
const email = `first-admin-${ts}@example.com`;
let userId: string;
let admins: string[] = [];

/** Runs the command of the server guides, as on a server. */
const grant = (extra: Record<string, string> = {}) =>
  new Promise<{ code: number; output: string }>((resolve) => {
    execFile(process.execPath, [require.resolve("tsx/cli"), path.resolve(__dirname, "..", "scripts", "provisionFirstSuperAdmin.ts")], {
      cwd: path.resolve(__dirname, ".."),
      env: {
        ...process.env, NODE_ENV: "production", ADMIN_GRANT_TARGET_USER_ID: userId, ADMIN_GRANT_EXPECTED_EMAIL: email, ADMIN_GRANT_OPERATOR: "Person One",
        ADMIN_GRANT_APPROVED_BY: "Person Two", ADMIN_GRANT_CHANGE_ID: "TEST-1", CONFIRM_PRODUCTION_ADMIN_GRANT: `GRANT_SUPER_ADMIN_TO:${userId}`, ...extra,
      },
    }, (error, stdout, stderr) => resolve({ code: error ? 1 : 0, output: stdout + stderr }));
  });

before(async () => {
  userId = (await prisma.user.create({ data: { email, passwordHash: "x", fullName: "First Admin" } })).id;
  // The seeded admins step aside for this test, which needs a server that has none.
  admins = (await prisma.user.findMany({ where: { platformRole: "super_admin" }, select: { id: true } })).map((user) => user.id);
  await prisma.user.updateMany({ where: { id: { in: admins } }, data: { platformRole: null } });
});

after(async () => {
  await prisma.auditLog.deleteMany({ where: { entityId: userId } });
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.user.updateMany({ where: { id: { in: admins } }, data: { platformRole: "super_admin" } });
  await prisma.$disconnect();
});

test("the first Super Admin is made once, by two people, and only on a server", async () => {
  assert.match((await grant({ NODE_ENV: "development" })).output, /Refusing to run/);
  assert.match((await grant({ ADMIN_GRANT_APPROVED_BY: "person one" })).output, /must be different people/);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).platformRole, null);

  const made = await grant();
  assert.equal(made.code, 0, made.output);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).platformRole, "super_admin");
  assert.equal(await prisma.auditLog.count({ where: { entityId: userId, action: "platform.super_admin_provisioned" } }), 1);

  const again = await grant();
  assert.equal(again.code, 1);
  assert.match(again.output, /found 1 existing Super Admin/);
});
