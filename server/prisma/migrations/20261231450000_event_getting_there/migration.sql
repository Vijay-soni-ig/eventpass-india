-- "Getting there" on the public event page: the nearest public transport and parking, in the organizer's words.
ALTER TABLE "events" ADD COLUMN "transit_info" TEXT;
ALTER TABLE "events" ADD COLUMN "parking_info" TEXT;
