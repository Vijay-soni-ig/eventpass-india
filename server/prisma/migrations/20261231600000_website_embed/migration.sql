-- The organizer's own websites that may show their events in a frame (tickets and the stall map). Empty: none may.
ALTER TABLE "organizers" ADD COLUMN "embedDomains" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
