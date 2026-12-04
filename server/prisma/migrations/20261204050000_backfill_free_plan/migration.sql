-- Organizers that have no subscription row at all (created before plans existed) see no plan
-- in their workspace. Put them on the Free plan, same as a new organizer. Organizers that already
-- have any subscription (trial, paid, cancelled) are left untouched. Safe to run more than once.
INSERT INTO "subscriptions"
    ("id", "organizerId", "planId", "status", "currentPeriodStart", "currentPeriodEnd", "trialEndsAt", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, o."id", 'plan-free', 'active', NOW(), NULL, NULL, NOW(), NOW()
FROM "organizers" o
WHERE NOT EXISTS (SELECT 1 FROM "subscriptions" s WHERE s."organizerId" = o."id")
  AND EXISTS (SELECT 1 FROM "plans" WHERE "id" = 'plan-free');
