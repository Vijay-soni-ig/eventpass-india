-- Post-event feedback: a rating (and optional comment) from people who went, asked for the morning after the event.
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_FEEDBACK_REQUEST';

ALTER TABLE "events" ADD COLUMN "feedback_enabled" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "event_feedback" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" VARCHAR(2000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "event_feedback_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "event_feedback_rating_check" CHECK ("rating" BETWEEN 1 AND 5)
);

CREATE UNIQUE INDEX "event_feedback_eventId_userId_key" ON "event_feedback"("eventId", "userId");
CREATE INDEX "event_feedback_eventId_createdAt_idx" ON "event_feedback"("eventId", "createdAt");

ALTER TABLE "event_feedback" ADD CONSTRAINT "event_feedback_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_feedback" ADD CONSTRAINT "event_feedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
