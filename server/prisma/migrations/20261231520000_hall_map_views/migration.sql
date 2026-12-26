-- How often a hall's published map was looked at, and how often of those in 3D. Only totals: nothing about who looked.
-- Kept by hall, not by floor plan, so the count goes on when a new version of the plan is published.
CREATE TABLE "hall_map_views" (
    "hallId" TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    "views3d" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hall_map_views_pkey" PRIMARY KEY ("hallId")
);

ALTER TABLE "hall_map_views" ADD CONSTRAINT "hall_map_views_hallId_fkey" FOREIGN KEY ("hallId") REFERENCES "exhibition_halls"("id") ON DELETE CASCADE ON UPDATE CASCADE;
