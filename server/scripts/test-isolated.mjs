// Runs the server test suite against a dedicated, freshly migrated and seeded
// "<database>_test" database so tests never see (or pollute) your dev data.
//
//   npm run test:isolated                       -> whole suite
//   npm run test:isolated -- tests/foo.test.ts  -> chosen files
//   npm run test:isolated -- --fresh            -> use a brand-new, uniquely named test DB
//                                                  (nothing is dropped; delete old ones yourself)
//
// The suite creates rows it does not always delete; on the shared dev database that
// accumulates until paged discovery tests start failing. CI already uses a fresh DB.
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envFile = join(root, ".env");
  if (existsSync(envFile)) {
    const match = readFileSync(envFile, "utf8").match(/^DATABASE_URL\s*=\s*"?([^"\r\n]+)"?/m);
    if (match) return match[1];
  }
  throw new Error("DATABASE_URL is not set and server/.env has none.");
}

const args = process.argv.slice(2);
const fresh = args.includes("--fresh");
const files = args.filter((arg) => arg !== "--fresh");

const base = new URL(readDatabaseUrl());
const devName = base.pathname.replace(/^\//, "").replace(/_test(_\d+)?$/, "");
const testName = fresh ? `${devName}_test_${Date.now()}` : `${devName}_test`;
const testUrl = new URL(base);
testUrl.pathname = `/${testName}`;

const env = { ...process.env, DATABASE_URL: testUrl.toString() };
const run = (cmd, cmdArgs) => {
  const result = spawnSync(cmd, cmdArgs, { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

console.log(`\n[test:isolated] database: ${testName}`);
// `migrate deploy` creates the database when it does not exist yet.
run("npx", ["prisma", "migrate", "deploy"]);
run("npx", ["tsx", "prisma/seed.ts"]);

// A quoted glob (expanded by node:test itself) avoids Windows' command-line length limit.
const targets = files.length ? files : ['"tests/*.test.ts"'];
run("npx", ["tsx", "--test", "--import", "./tests/testSetup.ts", "--test-concurrency=1", ...targets]);
