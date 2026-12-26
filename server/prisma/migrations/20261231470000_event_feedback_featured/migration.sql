-- Comments the organizer picks for "What people said" on the public event page.
ALTER TABLE "event_feedback" ADD COLUMN "featured_at" TIMESTAMP(3);
CREATE INDEX "event_feedback_eventId_featured_at_idx" ON "event_feedback"("eventId", "featured_at");
