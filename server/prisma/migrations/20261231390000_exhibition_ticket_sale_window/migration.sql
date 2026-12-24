-- Exhibition ticket types get a description and an optional sale window.
-- All three are nullable, so existing ticket types keep selling exactly as before.
ALTER TABLE "ticket_types"
  ADD COLUMN "description" TEXT,
  ADD COLUMN "saleStartsAt" TIMESTAMP(3),
  ADD COLUMN "saleEndsAt" TIMESTAMP(3);

-- The exhibition ticket type now owns these values, so keep any already set on its linked Event ticket type.
UPDATE "ticket_types" AS t
SET "description" = e."description", "saleStartsAt" = e."saleStartsAt", "saleEndsAt" = e."saleEndsAt"
FROM "event_ticket_types" AS e
WHERE e."legacyTicketTypeId" = t."id"
  AND (e."description" IS NOT NULL OR e."saleStartsAt" IS NOT NULL OR e."saleEndsAt" IS NOT NULL);
