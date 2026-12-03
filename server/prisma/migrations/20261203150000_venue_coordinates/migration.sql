-- Optional map pin for a venue. Both columns are set together or both stay NULL (enforced in the API and here).
ALTER TABLE "venues" ADD COLUMN "latitude" DOUBLE PRECISION;
ALTER TABLE "venues" ADD COLUMN "longitude" DOUBLE PRECISION;
ALTER TABLE "venues" ADD CONSTRAINT "venues_coordinates_check" CHECK (
  ("latitude" IS NULL AND "longitude" IS NULL)
  OR ("latitude" IS NOT NULL AND "longitude" IS NOT NULL AND "latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180)
);
