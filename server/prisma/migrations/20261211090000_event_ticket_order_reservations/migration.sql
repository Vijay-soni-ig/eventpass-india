-- An order can cover several reservations (one per ticket type), all paid by one payment.
ALTER TABLE "event_ticket_reservations" ADD COLUMN "orderId" TEXT;

-- Every existing order covers exactly the reservation it was created from.
UPDATE "event_ticket_reservations" AS r
SET "orderId" = o."id"
FROM "event_ticket_orders" AS o
WHERE o."reservationId" = r."id";

CREATE INDEX "event_ticket_reservations_orderId_idx" ON "event_ticket_reservations"("orderId");

ALTER TABLE "event_ticket_reservations" ADD CONSTRAINT "event_ticket_reservations_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "event_ticket_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- New orders no longer point at a single reservation, and a mixed order has no single unit price.
ALTER TABLE "event_ticket_orders" ALTER COLUMN "reservationId" DROP NOT NULL;
ALTER TABLE "event_ticket_orders" ALTER COLUMN "unitPrice" DROP NOT NULL;
