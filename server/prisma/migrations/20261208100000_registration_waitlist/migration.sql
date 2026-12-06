-- Waitlist: people who register after capacity is reached queue as WAITLISTED
-- (they do not consume capacity) and are promoted automatically when a seat frees up.
ALTER TYPE "EventRegistrationStatus" ADD VALUE IF NOT EXISTS 'WAITLISTED';

ALTER TABLE "event_registration_settings" ADD COLUMN "waitlistEnabled" BOOLEAN NOT NULL DEFAULT false;
