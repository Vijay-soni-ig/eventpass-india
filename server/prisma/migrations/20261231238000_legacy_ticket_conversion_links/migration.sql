-- Links used by the conversion of old exhibition bookings (ticket_bookings) into Event ticket orders.
-- Both columns are nullable and only filled by server/scripts/convert-legacy-ticket-bookings.ts.
ALTER TABLE "event_ticket_orders" ADD COLUMN "legacy_ticket_booking_id" TEXT;
CREATE UNIQUE INDEX "event_ticket_orders_legacy_ticket_booking_id_key" ON "event_ticket_orders"("legacy_ticket_booking_id");

ALTER TABLE "event_tickets" ADD COLUMN "legacy_qr_code" TEXT;
CREATE UNIQUE INDEX "event_tickets_legacy_qr_code_key" ON "event_tickets"("legacy_qr_code");
