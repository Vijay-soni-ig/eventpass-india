import { createHmac } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/**
 * Guest checkout emails a 6-digit code that a browser test can't read. This fixture shortcut
 * replaces the hash of the newest unused code for `email` with the hash of a known code, the
 * same HMAC the server uses (server/src/lib/emailLoginCode.ts). Everything after that, verify,
 * sign-in, reservation and order, goes through the real API.
 */
export async function plantEmailLoginCode(email: string, code = "246810"): Promise<string> {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("plantEmailLoginCode needs JWT_SECRET in the test environment");
  const { PrismaClient } = require("../../server/node_modules/@prisma/client");
  const prisma = new PrismaClient();
  try {
    const normalized = email.trim().toLowerCase();
    const record = await prisma.emailLoginCode.findFirst({
      where: { email: normalized, usedAt: null },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    if (!record) throw new Error(`plantEmailLoginCode: no pending code for ${normalized}`);
    await prisma.emailLoginCode.update({
      where: { id: record.id },
      data: { codeHash: createHmac("sha256", secret).update(`${normalized}:${code}`).digest("hex") },
    });
    return code;
  } finally {
    await prisma.$disconnect();
  }
}
