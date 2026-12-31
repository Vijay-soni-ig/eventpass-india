-- "Your weekend plan": the weekly events email people ask for on the home page. A new table only; nothing existing changes.
CREATE TABLE "weekly_events_subscribers" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "city" TEXT,
    "consent_text" TEXT NOT NULL,
    "consent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_at" TIMESTAMP(3),
    "unsubscribed_at" TIMESTAMP(3),
    "last_sent_week" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "weekly_events_subscribers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "weekly_events_subscribers_email_key" ON "weekly_events_subscribers"("email");
CREATE INDEX "weekly_events_subscribers_confirmed_at_unsubscribed_at_last_idx" ON "weekly_events_subscribers"("confirmed_at", "unsubscribed_at", "last_sent_week");
