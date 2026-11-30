-- Pin the database's default session timezone to UTC.
--
-- Prisma stores DateTime in timezone-naive `timestamp(3)` columns, always as UTC.
-- Raw SQL that compares such a column with a JS Date parameter (e.g. reservation
-- `expiresAt > $now` in lib/ticketInventory.ts) is converted using the Postgres
-- session timezone. On a server set to a non-UTC zone (Asia/Kolkata is common for
-- India-hosted databases) a hold that expires in 10 minutes reads as ALREADY
-- EXPIRED, is not counted, and the last ticket can be sold twice.
--
-- Applies to NEW sessions on this database; existing pooled connections pick it
-- up when they reconnect (restart the API after migrating).
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC');
END
$$;
