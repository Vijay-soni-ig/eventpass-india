ALTER TABLE "event_seats" ADD COLUMN "x" DOUBLE PRECISION, ADD COLUMN "y" DOUBLE PRECISION;

CREATE TABLE "event_seat_layouts" (
  "id" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "stageLabel" TEXT NOT NULL DEFAULT 'Stage',
  "stageX" DOUBLE PRECISION NOT NULL DEFAULT 350,
  "stageY" DOUBLE PRECISION NOT NULL DEFAULT 20,
  "stageWidth" DOUBLE PRECISION NOT NULL DEFAULT 300,
  "stageHeight" DOUBLE PRECISION NOT NULL DEFAULT 60,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "event_seat_layouts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "event_seat_layouts_eventId_key" ON "event_seat_layouts"("eventId");
ALTER TABLE "event_seat_layouts" ADD CONSTRAINT "event_seat_layouts_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
