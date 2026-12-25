-- Minimum age to attend an event (18 = "18+"). Null means not stated.
ALTER TABLE "events" ADD COLUMN "ageLimit" INTEGER;
ALTER TABLE "events" ADD CONSTRAINT "events_ageLimit_range" CHECK ("ageLimit" IS NULL OR ("ageLimit" >= 1 AND "ageLimit" <= 21));
