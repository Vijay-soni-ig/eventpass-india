-- The view from a seat: heights of the stage and of each section, and the switch that shows it to visitors.
-- The seating plan picture lies under the seats on the organizer's own map only.
ALTER TABLE "event_seat_layouts"
  ADD COLUMN "seatViewEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "stageElevation" DOUBLE PRECISION NOT NULL DEFAULT 1,
  ADD COLUMN "stageWidthMetres" DOUBLE PRECISION,
  ADD COLUMN "sectionHeights" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "planUrl" TEXT,
  ADD COLUMN "planX" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "planY" DOUBLE PRECISION NOT NULL DEFAULT 0,
  ADD COLUMN "planWidth" DOUBLE PRECISION NOT NULL DEFAULT 1000,
  ADD COLUMN "planAspect" DOUBLE PRECISION NOT NULL DEFAULT 1,
  ADD COLUMN "planOpacity" INTEGER NOT NULL DEFAULT 60;

-- A seat with a pillar, a rail or a steep angle in the way. Buyers are told before they choose it.
ALTER TABLE "event_seats" ADD COLUMN "limitedView" BOOLEAN NOT NULL DEFAULT false;
