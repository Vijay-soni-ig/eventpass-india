-- Where each ticket order came from (utm_source / utm_campaign). Additive only.
ALTER TABLE "event_ticket_orders" ADD COLUMN "source" VARCHAR(40);
ALTER TABLE "event_ticket_orders" ADD COLUMN "campaign" VARCHAR(40);
CREATE INDEX "event_ticket_orders_eventId_source_idx" ON "event_ticket_orders"("eventId", "source");
