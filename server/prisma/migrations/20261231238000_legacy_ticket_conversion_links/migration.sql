-- Links used by the conversion of old exhibition bookings (ticket_bookings) into Event ticket orders.
-- Both columns are nullable and only filled by server/scripts/convert-legacy-ticket-bookings.ts.
ALTER TABLE "event_ticket_orders" ADD COLUMN "legacy_ticket_booking_id" TEXT;
CREATE UNIQUE INDEX "event_ticket_orders_legacy_ticket_booking_id_key" ON "event_ticket_orders"("legacy_ticket_booking_id");

ALTER TABLE "event_tickets" ADD COLUMN "legacy_qr_code" TEXT;
CREATE UNIQUE INDEX "event_tickets_legacy_qr_code_key" ON "event_tickets"("legacy_qr_code");

-- Converted bookings are moved here whole (row, door scans, linked leads) so the conversion can be undone.
CREATE TABLE "legacy_ticket_booking_archive" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "booking" JSONB NOT NULL,
    "check_ins" JSONB NOT NULL,
    "leads" JSONB NOT NULL,
    "archived_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "legacy_ticket_booking_archive_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "legacy_ticket_booking_archive_order_id_key" ON "legacy_ticket_booking_archive"("order_id");
