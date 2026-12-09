-- The organizer can say why an exhibition application was not approved (or add a note when approving),
-- the same way standalone event applications already carry reviewNote.
ALTER TABLE "exhibition_exhibitors" ADD COLUMN "reviewNote" VARCHAR(500);
