-- An exhibition ticket is for one chosen day unless the organizer sells it for every day of the exhibition.
ALTER TABLE "ticket_types" ADD COLUMN "allDays" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "event_ticket_types" ADD COLUMN "allDays" BOOLEAN NOT NULL DEFAULT false;
