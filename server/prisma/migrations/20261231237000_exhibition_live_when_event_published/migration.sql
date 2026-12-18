-- Publishing an exhibition from its event workspace (POST /api/events/:id/publish) used to publish only the Event and
-- leave the Exhibition a draft, so its tickets could not be bought and its visitors could not be checked in. The
-- route now makes both live. Repair exhibitions already left behind: a draft whose Event is published goes live with
-- the Event's visibility. Archived events and every other status are left alone.
UPDATE "exhibitions" AS x
SET "status" = 'live', "visibility" = e."visibility", "updatedAt" = NOW()
FROM "events" AS e
WHERE x."eventId" = e."id"
  AND x."status" = 'draft'
  AND e."status" = 'PUBLISHED'
  AND e."archivedAt" IS NULL;
