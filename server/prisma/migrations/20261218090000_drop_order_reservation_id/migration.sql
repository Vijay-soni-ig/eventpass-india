-- Every order reaches its reservations through event_ticket_reservations.orderId (backfilled in
-- 20261211090000). Make sure no older order is left pointing only through reservationId, then drop it.
UPDATE "event_ticket_reservations" AS r
SET "orderId" = o."id"
FROM "event_ticket_orders" AS o
WHERE o."reservationId" = r."id" AND r."orderId" IS NULL;

ALTER TABLE "event_ticket_orders" DROP CONSTRAINT "event_ticket_orders_reservationId_fkey";
DROP INDEX "event_ticket_orders_reservationId_key";
ALTER TABLE "event_ticket_orders" DROP COLUMN "reservationId";
