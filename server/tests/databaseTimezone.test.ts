import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import { isUtcTimezone, assertDatabaseTimezoneUtc } from "../src/lib/databaseTimezone";

after(async () => {
  await prisma.$disconnect();
});

test("isUtcTimezone recognises UTC spellings and rejects regional zones", () => {
  for (const zone of ["UTC", "Etc/UTC", "utc", "GMT"]) assert.equal(isUtcTimezone(zone), true, zone);
  for (const zone of ["Asia/Calcutta", "Asia/Kolkata", "America/New_York", ""]) assert.equal(isUtcTimezone(zone), false, zone);
});

test("the database session timezone is UTC (migration 20261129130000_database_timezone_utc)", async () => {
  const rows = await prisma.$queryRaw<Array<{ TimeZone: string }>>`SHOW timezone`;
  assert.ok(isUtcTimezone(rows[0].TimeZone), `database timezone is ${rows[0].TimeZone}; run prisma migrate deploy`);
  await assert.doesNotReject(assertDatabaseTimezoneUtc());
});

test("a timestamp column holding a future UTC expiry compares as future against a JS Date", async () => {
  // This is exactly the comparison ticketInventory.ts makes for reservation holds.
  const now = new Date();
  const inTenMinutes = new Date(now.getTime() + 10 * 60_000);
  const rows = await prisma.$queryRaw<Array<{ future: boolean }>>`
    SELECT (CAST(${inTenMinutes} AS timestamp) > ${now}) AS "future"
  `;
  assert.equal(rows[0].future, true, "a hold expiring in 10 minutes must not read as already expired");
});
