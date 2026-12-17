ALTER TABLE "event_tickets" ADD COLUMN "seat_label" TEXT;

CREATE TABLE "event_seats" (
  "id" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "eventTicketTypeId" TEXT NOT NULL,
  "section" TEXT NOT NULL,
  "row" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  "accessible" BOOLEAN NOT NULL DEFAULT false,
  "blocked" BOOLEAN NOT NULL DEFAULT false,
  "heldByReservationId" TEXT,
  "ticketId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "event_seats_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "event_seats_eventId_section_row_number_key" ON "event_seats"("eventId","section","row","number");
CREATE INDEX "event_seats_eventTicketTypeId_idx" ON "event_seats"("eventTicketTypeId");
CREATE INDEX "event_seats_eventId_section_row_position_idx" ON "event_seats"("eventId","section","row","position");
CREATE INDEX "event_seats_heldByReservationId_idx" ON "event_seats"("heldByReservationId");
CREATE INDEX "event_seats_ticketId_idx" ON "event_seats"("ticketId");
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_eventTicketTypeId_fkey" FOREIGN KEY ("eventTicketTypeId") REFERENCES "event_ticket_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_heldByReservationId_fkey" FOREIGN KEY ("heldByReservationId") REFERENCES "event_ticket_reservations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "event_tickets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
