-- One ticket of an event ticket order can be refunded on its own.
ALTER TABLE "refunds" ADD COLUMN "eventTicketId" TEXT;

CREATE INDEX "refunds_eventTicketId_idx" ON "refunds"("eventTicketId");

ALTER TABLE "refunds" ADD CONSTRAINT "refunds_eventTicketId_fkey" FOREIGN KEY ("eventTicketId") REFERENCES "event_tickets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
