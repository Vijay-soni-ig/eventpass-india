-- The website words for each plan, edited by platform admins next to its price.
-- ("description" stays an internal note; "features" stays the feature contract.)
ALTER TABLE "plans"
  ADD COLUMN "websiteTagline" TEXT,
  ADD COLUMN "websitePoints" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "websiteSupport" TEXT,
  ADD COLUMN "recommended" BOOLEAN NOT NULL DEFAULT false;

UPDATE "plans" AS p
SET "websiteTagline" = w.tagline, "websitePoints" = w.points, "websiteSupport" = w.support, "recommended" = w.recommended
FROM (VALUES
  ('plan-free',           'Try it with one small event',              ARRAY['Every feature included'],              'Help centre',                      false),
  ('plan-events-monthly', 'Workshops, classes, meetups and shows',    ARRAY['Repeat an event on more dates'],       'Email',                            true),
  ('plan-events-yearly',  'Events all year, paid once',               ARRAY['Repeat an event on more dates'],       'Email',                            false),
  ('plan-basic',          'Small fairs and conferences',              ARRAY['Everything in Free'],                  'Email',                            false),
  ('plan-starter',        'Regular exhibitions and conferences',      ARRAY['Everything in Basic'],                 'Email, reply in 1 working day',    true),
  ('plan-growth',         'Large trade shows',                        ARRAY['Help with your first floor plan'],     'Phone and priority email',         false),
  ('plan-growth-annual',  'Growth for every event you run in a year', ARRAY['Onboarding call for your team'],       'Phone and priority email',         false),
  ('plan-enterprise',     'No limits, your own terms and contact person', ARRAY['Service-level agreement'],         'Your own account manager',         false)
) AS w(id, tagline, points, support, recommended)
WHERE p."id" = w.id;

-- Growth is sold as one event, like the website has always said, but its row allowed 5.
-- Everyone who has it or is paying for it now keeps 5 for the period they bought.
ALTER TABLE "subscriptions"  ADD COLUMN "eventLimitOverride" INTEGER;
ALTER TABLE "plan_purchases" ADD COLUMN "eventLimitOverride" INTEGER;

UPDATE "subscriptions" s SET "eventLimitOverride" = p."eventLimit" FROM "plans" p
WHERE p."id" = 'plan-growth' AND s."planId" = p."id" AND p."eventLimit" > 1;
UPDATE "plan_purchases" pp SET "eventLimitOverride" = p."eventLimit" FROM "plans" p
WHERE p."id" = 'plan-growth' AND pp."planId" = p."id" AND p."eventLimit" > 1;
UPDATE "plans" SET "eventLimit" = 1 WHERE "id" = 'plan-growth' AND "eventLimit" = 5;
