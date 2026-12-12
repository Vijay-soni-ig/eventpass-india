-- A hall has at most one draft floor plan. The editor only ever opened the most recently edited draft, so any
-- other draft in the same hall (left behind by a race or API use) was invisible. Keep the most recently edited
-- draft per hall and archive the others (archived plans stay listed and can be copied back into a draft).
UPDATE "floor_plans" AS fp
SET "status" = 'archived'::"public"."FloorPlanStatus"
WHERE fp."status" = 'draft'::"public"."FloorPlanStatus"
  AND EXISTS (
    SELECT 1 FROM "floor_plans" AS other
    WHERE other."hallId" = fp."hallId"
      AND other."status" = 'draft'::"public"."FloorPlanStatus"
      AND (other."updatedAt" > fp."updatedAt" OR (other."updatedAt" = fp."updatedAt" AND other."id" > fp."id"))
  );

CREATE UNIQUE INDEX "floor_plans_one_draft_per_hall_idx"
ON "floor_plans"("hallId")
WHERE "status" = 'draft'::"public"."FloorPlanStatus";
