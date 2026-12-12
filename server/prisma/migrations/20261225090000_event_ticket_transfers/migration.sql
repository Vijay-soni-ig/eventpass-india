-- Ticket transfers: a ticket holder can hand an unused ticket to another account. This keeps the
-- history, and lets the in-app notice carry the new notification type.
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_TICKET_RECEIVED';

CREATE TABLE "event_ticket_transfers" (
    "id" TEXT NOT NULL,
    "event_ticket_id" TEXT NOT NULL,
    "from_user_id" TEXT NOT NULL,
    "to_user_id" TEXT NOT NULL,
    "from_name" TEXT NOT NULL,
    "to_name" TEXT NOT NULL,
    "to_email" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_ticket_transfers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "event_ticket_transfers_event_ticket_id_created_at_idx" ON "event_ticket_transfers"("event_ticket_id", "created_at");
CREATE INDEX "event_ticket_transfers_to_user_id_idx" ON "event_ticket_transfers"("to_user_id");

ALTER TABLE "event_ticket_transfers" ADD CONSTRAINT "event_ticket_transfers_ticket_fkey" FOREIGN KEY ("event_ticket_id") REFERENCES "event_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
