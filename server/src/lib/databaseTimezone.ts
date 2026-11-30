import { prisma } from "./prisma";

/**
 * Prisma stores DateTime as UTC in timezone-naive columns. Raw SQL that compares
 * those columns with JS Date parameters (ticket-hold expiry, stall-hold expiry...)
 * is converted using the Postgres SESSION timezone, so a non-UTC server makes
 * future expiries read as already expired and silently disables sold-out checks.
 * Migration 20261129130000_database_timezone_utc pins the database default to UTC;
 * this guard makes a mis-configured database fail loudly instead of overselling.
 */
export function isUtcTimezone(value: string): boolean {
  return ["utc", "etc/utc", "gmt", "etc/gmt", "z", "zulu", "etc/zulu", "universal", "etc/universal"].includes(value.trim().toLowerCase());
}

export async function assertDatabaseTimezoneUtc(): Promise<void> {
  const rows = await prisma.$queryRaw<Array<{ TimeZone: string }>>`SHOW timezone`;
  const zone = rows[0]?.TimeZone ?? "";
  if (isUtcTimezone(zone)) return;
  const message =
    `Database session timezone is "${zone}", expected UTC. ` +
    `Run "prisma migrate deploy" (migration 20261129130000_database_timezone_utc) or set ` +
    `"ALTER DATABASE <name> SET timezone TO 'UTC'", then restart the API.`;
  if (process.env.NODE_ENV === "production") throw new Error(message);
  console.warn(`[startup] ${message}`);
}
