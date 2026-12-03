-- Launch plan catalogue (decided 2026-12-03): every plan is 0% commission and
-- organizers collect ticket/stall money in their own Razorpay account.
--   Free           INR 0         1 active event,  300 visitors,  20 exhibitors/stalls,  2 team seats
--   Starter        INR 14,999    per event: 1 active event, 2,000 visitors, 100 exhibitors/stalls, 5 seats
--   Growth         INR 24,999    per event: 10,000 visitors, 300 exhibitors/stalls, 15 seats
--                  (keeps its existing cap of 5 active events until per-event credits replace it)
--   Growth Annual  INR 1,49,000  per year: up to 12 active events, Growth limits
--   Enterprise     custom        unlimited (unchanged)
-- New organizers start on Free (active). Existing subscriptions are not moved.

INSERT INTO "plans"
    ("id", "code", "name", "description", "billingInterval", "price", "currency", "active",
     "eventLimit", "visitorLimit", "exhibitorLimit", "stallLimit", "teamMemberLimit", "features",
     "createdAt", "updatedAt")
VALUES
    ('plan-free', 'free', 'Free',
     'Free forever for small events: 1 active event, 300 visitors, 20 exhibitors and stalls, 2 team seats. 0% commission.',
     'custom', 0.00, 'INR', true,
     1, 300, 20, 20, 2,
     '{"exhibition_management":true,"stall_management":true,"ticket_management":true,"exhibitor_management":true,"visitor_registration":true,"qr_checkin":true,"lead_management":true,"analytics":true,"documents":true,"team_management":true,"refunds":true,"payments":true,"supportLevel":"community"}'::jsonb,
     '2026-12-03 00:00:00', '2026-12-03 00:00:00'),
    ('plan-growth-annual', 'growth_annual', 'Growth Annual',
     'INR 1,49,000 per year: up to 12 active events with Growth limits (10,000 visitors, 300 exhibitors and stalls, 15 seats). 0% commission.',
     'yearly', 149000.00, 'INR', true,
     12, 10000, 300, 300, 15,
     '{"exhibition_management":true,"stall_management":true,"ticket_management":true,"exhibitor_management":true,"visitor_registration":true,"qr_checkin":true,"lead_management":true,"analytics":true,"documents":true,"team_management":true,"refunds":true,"payments":true,"supportLevel":"priority"}'::jsonb,
     '2026-12-03 00:00:00', '2026-12-03 00:00:00')
ON CONFLICT ("id") DO NOTHING;

UPDATE "plans" SET
    "description" = 'INR 14,999 per event: 1 active event, 2,000 visitors, 100 exhibitors and stalls, 5 team seats. 0% commission.',
    "eventLimit" = 1, "visitorLimit" = 2000, "exhibitorLimit" = 100, "stallLimit" = 100, "teamMemberLimit" = 5,
    "updatedAt" = '2026-12-03 00:00:00'
WHERE "id" = 'plan-starter';

UPDATE "plans" SET
    "description" = 'INR 24,999 per event: 10,000 visitors, 300 exhibitors and stalls, 15 team seats. 0% commission.',
    "eventLimit" = 5, "visitorLimit" = 10000, "exhibitorLimit" = 300, "stallLimit" = 300, "teamMemberLimit" = 15,
    "updatedAt" = '2026-12-03 00:00:00'
WHERE "id" = 'plan-growth';
