import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

process.env.NODE_ENV = "test";
process.env.CORS_ORIGINS = "https://app.example.com";

import { app } from "../src/app";

async function withServer<T>(run: (baseUrl: string) => Promise<T>): Promise<T> {
  const server = app.listen(0);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    return await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("does not expose exhibitor documents through the public uploads path", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/uploads/exhibitor-documents/test.pdf`);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("content-type")?.startsWith("application/json"), true);
  });
});

test("keeps upload boundary inaccessible even when a path resembles a stored document", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/uploads/exhibitor-documents/../../server/src/app.ts`);
    assert.notEqual(response.status, 200);
  });
});

test("does not serve private participant documents or media from the uploads folder", async () => {
  for (const folder of ["participant-documents", "participant-media-private"]) {
    const dir = path.join(__dirname, "..", "uploads", folder);
    const created = !fs.existsSync(dir);
    fs.mkdirSync(dir, { recursive: true });
    const name = `${crypto.randomUUID()}.pdf`;
    const file = path.join(dir, name);
    fs.writeFileSync(file, "%PDF-1.4 private identity document");
    try {
      await withServer(async (baseUrl) => {
        const response = await fetch(`${baseUrl}/uploads/${folder}/${name}`);
        assert.equal(response.status, 404, `${folder} must not be public`);
        assert.ok(!(await response.text()).includes("private identity document"));
      });
    } finally {
      fs.rmSync(file, { force: true });
      if (created) fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
