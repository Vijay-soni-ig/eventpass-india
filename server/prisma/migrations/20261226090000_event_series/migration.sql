-- Event series: group related events (a weekly workshop, a multi-city tour) so the public event
-- page can link to the other dates.
CREATE TABLE "event_series" (
    "id" TEXT NOT NULL,
    "organizer_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_series_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "event_series_events" (
    "id" TEXT NOT NULL,
    "series_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_series_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "event_series_organizer_id_idx" ON "event_series"("organizer_id");
CREATE UNIQUE INDEX "event_series_events_event_id_key" ON "event_series_events"("event_id");
CREATE INDEX "event_series_events_series_id_position_idx" ON "event_series_events"("series_id", "position");

ALTER TABLE "event_series_events" ADD CONSTRAINT "event_series_events_series_fkey" FOREIGN KEY ("series_id") REFERENCES "event_series"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_series_events" ADD CONSTRAINT "event_series_events_event_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
