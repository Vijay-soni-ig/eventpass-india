# ExhibitTix release and rollback procedure

Status: written from the repository (2026-12-19). **Not yet rehearsed on a hosted environment.** Record the rehearsal date at the bottom once someone has run it.

## How a release works here

- The API container starts with `npx prisma migrate deploy && node dist/index.js` (`server/Dockerfile`). Migrations are forward-only and run on every start.
- The container is healthy when `GET /api/health/ready` returns 200. The frontend container waits for the API to be healthy.
- Two data conversions also run at API start, under advisory locks: old ticket bookings into Event tickets (`legacyTicketConversion`) and old leads into Event leads (`legacyLeadConversion`). Both MOVE rows into archive tables (`legacy_ticket_booking_archive`, `legacy_lead_archive`) rather than deleting them.

## Before every release

1. Take a backup and keep its `.sha256` file: `bash scripts/backup-db.sh` (see `docs/production-backup-recovery.md`).
2. Note the running image tags for `api` and `frontend`. These are what you go back to.
3. Read the new migrations in `server/prisma/migrations/` since the last release. Mark each one **additive** (new table, new nullable column, new index) or **breaking** (drop, rename, type change, new NOT NULL without default).

## Deciding how to roll back

| Situation | Action |
|---|---|
| Frontend only is broken | Redeploy the previous `frontend` image. No data is touched. |
| API is broken and every new migration is additive | Redeploy the previous `api` image. The old code ignores the new columns and tables. Do not restore the database. |
| API is broken and a migration was breaking | Stop the API, restore the pre-release backup (`scripts/restore-db.sh`, which needs `CONFIRM_PRODUCTION_RESTORE=YES` and a valid checksum), then start the previous image. Orders, payments and registrations made after the backup are lost from the database: list them first from the payment provider's dashboard and reconcile by hand. |
| A conversion produced wrong results | Ticket conversion can be reversed exactly: `npm run tickets:convert-legacy -- --undo` (server). The lead archive is a plain table copy; restore from `legacy_lead_archive` or from the backup. Stop the API first so the startup conversion does not run again. |

A migration that drops the legacy ticket or lead tables is breaking by definition. Ship it only in a release after the conversion has run in every environment, and treat it as "restore from backup" for rollback.

## After rolling back

1. `GET /api/health/ready` returns 200 and the site loads.
2. Sign in as an organizer, open Payments, and confirm the most recent payment is listed.
3. Compare the payment provider's last hour of captured payments against paid orders in the database. Fix any gap before reopening sales.
4. Write down what happened, the time, and what was restored.

## Rehearsal log

| Date | Who | Environment | Result |
|---|---|---|---|
| _not yet rehearsed_ | | | |
