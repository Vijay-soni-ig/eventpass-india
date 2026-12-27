-- Pillars, rails and walls of a hall, and photos taken from its seats. Both belong to the hall's own row, so they are
-- copied with it.
ALTER TABLE "event_seat_layouts"
  ADD COLUMN "obstacles" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "photos" JSONB NOT NULL DEFAULT '[]';
