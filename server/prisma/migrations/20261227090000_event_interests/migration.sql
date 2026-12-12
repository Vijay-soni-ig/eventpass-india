-- "I'm interested": a visitor's public-count signal on an event (only the count is shown to others).
CREATE TABLE "event_interests" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_interests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_interests_event_id_user_id_key" ON "event_interests"("event_id", "user_id");
CREATE INDEX "event_interests_user_id_created_at_idx" ON "event_interests"("user_id", "created_at");

ALTER TABLE "event_interests" ADD CONSTRAINT "event_interests_event_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_interests" ADD CONSTRAINT "event_interests_user_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
