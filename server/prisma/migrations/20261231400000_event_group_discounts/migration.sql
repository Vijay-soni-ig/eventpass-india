-- Automatic group discounts: N or more tickets in one order take a percentage off.
CREATE TABLE "event_group_discounts" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "min_quantity" INTEGER NOT NULL,
    "percent_off" DECIMAL(5,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "event_group_discounts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "event_group_discounts_min_quantity_check" CHECK ("min_quantity" >= 2),
    CONSTRAINT "event_group_discounts_percent_off_check" CHECK ("percent_off" > 0 AND "percent_off" < 100)
);

CREATE UNIQUE INDEX "event_group_discounts_eventId_min_quantity_key" ON "event_group_discounts"("eventId", "min_quantity");

ALTER TABLE "event_group_discounts" ADD CONSTRAINT "event_group_discounts_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Which tier made an order's discount, for the invoice line. Null for promo-code and undiscounted orders.
ALTER TABLE "event_ticket_orders" ADD COLUMN "group_discount_min_quantity" INTEGER;
ALTER TABLE "event_ticket_orders" ADD COLUMN "group_discount_percent" DECIMAL(5,2);
