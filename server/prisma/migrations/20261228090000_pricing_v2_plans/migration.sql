-- Pricing v2 (approved by the owner 2026-12-13): plans for small, medium and large
-- organizers, and for organizers who run many non-exhibition events.
--   Free            INR 0       1 live event, 300 attendees, 20 stalls, 2 seats (unchanged)
--   Events Monthly  INR 1,999   per month: unlimited events, 500 attendees per event, no exhibitions, 3 seats
--   Events Yearly   INR 19,999  per year:  same as Events Monthly
--   Basic           INR 4,999   per event: 1,000 attendees, 50 exhibitors and stalls, 3 seats
--   Starter         INR 14,999  per event: now 3,000 attendees, 150 exhibitors and stalls (was 2,000 / 100)
--   Growth          INR 24,999  per event: now 500 exhibitors and stalls (was 300)
--   Growth Annual   INR 1,49,000 per year: now 500 exhibitors and stalls (was 300)
-- Existing subscriptions keep their plan rows; only limits of existing plans are raised, never lowered.

-- A cap on attendees for each single event, next to the organizer-wide visitor limit.
-- Null means no per-event cap (every plan before this one).
ALTER TABLE "plans" ADD COLUMN "attendeePerEventLimit" INTEGER;

INSERT INTO "plans"
    ("id", "code", "name", "description", "billingInterval", "price", "currency", "active",
     "eventLimit", "visitorLimit", "exhibitorLimit", "stallLimit", "teamMemberLimit", "attendeePerEventLimit", "features",
     "createdAt", "updatedAt")
VALUES
    ('plan-basic', 'basic', 'Basic',
     'INR 4,999 per event: 1 event, 1,000 attendees, 50 exhibitors and stalls, 3 team seats. 0% commission.',
     'custom', 4999.00, 'INR', true,
     1, 1000, 50, 50, 3, NULL,
     '{"exhibition_management":true,"stall_management":true,"ticket_management":true,"exhibitor_management":true,"visitor_registration":true,"qr_checkin":true,"lead_management":true,"analytics":true,"documents":true,"team_management":true,"refunds":true,"payments":true,"supportLevel":"email"}'::jsonb,
     '2026-12-13 00:00:00', '2026-12-13 00:00:00'),
    ('plan-events-monthly', 'events_monthly', 'Events Monthly',
     'INR 1,999 per month: unlimited events (conferences, workshops, meetups, shows), up to 500 attendees each, 3 team seats. No exhibitions or stalls. 0% commission.',
     'monthly', 1999.00, 'INR', true,
     NULL, NULL, 0, 0, 3, 500,
     '{"exhibition_management":false,"stall_management":false,"ticket_management":true,"exhibitor_management":false,"visitor_registration":true,"qr_checkin":true,"lead_management":false,"analytics":true,"documents":true,"team_management":true,"refunds":true,"payments":true,"supportLevel":"email"}'::jsonb,
     '2026-12-13 00:00:00', '2026-12-13 00:00:00'),
    ('plan-events-yearly', 'events_yearly', 'Events Yearly',
     'INR 19,999 per year: unlimited events, up to 500 attendees each, 3 team seats. No exhibitions or stalls. 0% commission.',
     'yearly', 19999.00, 'INR', true,
     NULL, NULL, 0, 0, 3, 500,
     '{"exhibition_management":false,"stall_management":false,"ticket_management":true,"exhibitor_management":false,"visitor_registration":true,"qr_checkin":true,"lead_management":false,"analytics":true,"documents":true,"team_management":true,"refunds":true,"payments":true,"supportLevel":"email"}'::jsonb,
     '2026-12-13 00:00:00', '2026-12-13 00:00:00')
ON CONFLICT ("id") DO NOTHING;

UPDATE "plans" SET
    "description" = 'INR 14,999 per event: 1 event, 3,000 attendees, 150 exhibitors and stalls, 5 team seats. 0% commission.',
    "visitorLimit" = GREATEST(COALESCE("visitorLimit", 0), 3000),
    "exhibitorLimit" = GREATEST(COALESCE("exhibitorLimit", 0), 150),
    "stallLimit" = GREATEST(COALESCE("stallLimit", 0), 150),
    "updatedAt" = '2026-12-13 00:00:00'
WHERE "id" = 'plan-starter' AND "visitorLimit" IS NOT NULL AND "stallLimit" IS NOT NULL AND "exhibitorLimit" IS NOT NULL;

UPDATE "plans" SET
    "description" = 'INR 24,999 per event: 10,000 attendees, 500 exhibitors and stalls, 15 team seats. 0% commission.',
    "exhibitorLimit" = GREATEST(COALESCE("exhibitorLimit", 0), 500),
    "stallLimit" = GREATEST(COALESCE("stallLimit", 0), 500),
    "updatedAt" = '2026-12-13 00:00:00'
WHERE "id" = 'plan-growth' AND "stallLimit" IS NOT NULL AND "exhibitorLimit" IS NOT NULL;

UPDATE "plans" SET
    "description" = 'INR 1,49,000 per year: up to 12 events with Growth limits (10,000 attendees, 500 exhibitors and stalls, 15 seats). 0% commission.',
    "exhibitorLimit" = GREATEST(COALESCE("exhibitorLimit", 0), 500),
    "stallLimit" = GREATEST(COALESCE("stallLimit", 0), 500),
    "updatedAt" = '2026-12-13 00:00:00'
WHERE "id" = 'plan-growth-annual' AND "stallLimit" IS NOT NULL AND "exhibitorLimit" IS NOT NULL;

-- Every plan's attendee number now also applies to each single event, including
-- conferences, workshops and other events without an exhibition (before this,
-- only exhibition tickets were counted). Enterprise stays unlimited.
UPDATE "plans" SET "attendeePerEventLimit" = 300   WHERE "id" = 'plan-free'          AND "attendeePerEventLimit" IS NULL;
UPDATE "plans" SET "attendeePerEventLimit" = 1000  WHERE "id" = 'plan-basic'         AND "attendeePerEventLimit" IS NULL;
UPDATE "plans" SET "attendeePerEventLimit" = 3000  WHERE "id" = 'plan-starter'       AND "attendeePerEventLimit" IS NULL;
UPDATE "plans" SET "attendeePerEventLimit" = 10000 WHERE "id" = 'plan-growth'        AND "attendeePerEventLimit" IS NULL;
UPDATE "plans" SET "attendeePerEventLimit" = 10000 WHERE "id" = 'plan-growth-annual' AND "attendeePerEventLimit" IS NULL;
