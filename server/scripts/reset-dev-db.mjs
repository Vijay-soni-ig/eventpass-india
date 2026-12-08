// Resets the LOCAL development database to a clean, freshly migrated and seeded state.
//
//   npm --prefix server run db:reset-dev                 -> shows what it would do and exits
//   npm --prefix server run db:reset-dev -- --yes        -> drops every table, re-applies migrations, re-seeds
//
// Everything in the database is deleted, including accounts and events you made by hand, and there is no undo.
// It refuses anything that is not a local database, and refuses production.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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

const confirmed = process.argv.includes("--yes");
const url = new URL(readDatabaseUrl());
const database = url.pathname.replace(/^\//, "");
const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to reset a database with NODE_ENV=production.");
  process.exit(1);
}
if (!local) {
  console.error(`Refusing to reset "${database}" on ${url.hostname}: only a database on this machine can be reset.`);
  process.exit(1);
}
if (/prod|staging/i.test(database)) {
  console.error(`Refusing to reset "${database}": the name looks like a production or staging database.`);
  process.exit(1);
}

console.log(`Database: ${database} on ${url.hostname}`);
console.log("This deletes ALL data in it (hand-made accounts and events too), re-applies the migrations and re-seeds it.");
if (!confirmed) {
  console.log("Nothing was changed. Run again with --yes to do it.");
  process.exit(1);
}

const env = { ...process.env, DATABASE_URL: url.toString() };
const run = (cmd, args) => {
  const result = spawnSync(cmd, args, { cwd: root, env, stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
run("npx", ["prisma", "migrate", "reset", "--force", "--skip-seed"]);
run("npx", ["tsx", "prisma/seed.ts"]);
console.log("\nDone. Seed accounts use the password DevPassword123! (see server/prisma/seed.ts).");
