import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { isPublicStorageKey } from "../src/lib/storage";

/** Folders whose files are only ever sent after a permission check. */
const PRIVATE_FOLDERS = ["exhibitor-documents", "expo-record-photos", "participant-documents", "participant-media-private"];

test("every upload folder is either publicly readable or known to be private", () => {
  const source = fs.readFileSync(path.join(process.cwd(), "src", "middleware", "upload.ts"), "utf8");
  const folders = [...source.matchAll(/makeUploader\("([a-z0-9-]+)"/g)].map((match) => match[1]);
  assert.ok(folders.length > 10, "found the uploaders");
  const isPrivate = folders.filter((folder) => !isPublicStorageKey(`${folder}/picture.png`));
  assert.deepEqual(isPrivate.sort(), PRIVATE_FOLDERS);
});
