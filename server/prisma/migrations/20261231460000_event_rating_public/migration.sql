-- The organizer chooses whether the average rating is shown publicly; off until they turn it on.
ALTER TABLE "events" ADD COLUMN "rating_public" BOOLEAN NOT NULL DEFAULT false;
