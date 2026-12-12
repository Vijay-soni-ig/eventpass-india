-- Event reminders: remember which reminder (day before / morning of) went out for which event,
-- and let the in-app notice carry the two new notification types.
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_REMINDER_DAY_BEFORE';
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_REMINDER_MORNING';

CREATE TABLE "event_reminder_runs" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_reminder_runs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_reminder_runs_eventId_kind_key" ON "event_reminder_runs"("eventId", "kind");

ALTER TABLE "event_reminder_runs" ADD CONSTRAINT "event_reminder_runs_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
