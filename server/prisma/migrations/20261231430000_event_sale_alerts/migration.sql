-- "Notify me when sales open"
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_SALES_OPEN';

CREATE TABLE "event_sale_alerts" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "event_sale_alerts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_sale_alerts_eventId_userId_key" ON "event_sale_alerts"("eventId", "userId");
CREATE INDEX "event_sale_alerts_notifiedAt_eventId_idx" ON "event_sale_alerts"("notifiedAt", "eventId");

ALTER TABLE "event_sale_alerts" ADD CONSTRAINT "event_sale_alerts_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_sale_alerts" ADD CONSTRAINT "event_sale_alerts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
