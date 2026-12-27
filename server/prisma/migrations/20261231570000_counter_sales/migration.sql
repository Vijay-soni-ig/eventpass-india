-- Tickets an organizer's team sells or gives at the counter, and accounts made for the people who get them.
CREATE TYPE "EventCounterSaleKind" AS ENUM ('SALE', 'GUEST');

CREATE TYPE "EventCounterPaymentMethod" AS ENUM ('CASH', 'UPI', 'CARD', 'BANK', 'OTHER');

CREATE TYPE "EventGuestReason" AS ENUM ('GUEST', 'SPONSOR', 'VIP', 'PERFORMER', 'PRESS', 'STAFF', 'FREE_ENTRY', 'OTHER');

ALTER TABLE "users" ADD COLUMN     "guestSince" TIMESTAMP(3);

CREATE TABLE "event_counter_sales" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "kind" "EventCounterSaleKind" NOT NULL,
    "method" "EventCounterPaymentMethod",
    "reference" VARCHAR(80),
    "guestReason" "EventGuestReason",
    "note" VARCHAR(300),
    "soldByUserId" TEXT,
    "keptBackSeatIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "requestHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_counter_sales_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_counter_sales_orderId_key" ON "event_counter_sales"("orderId");

CREATE INDEX "event_counter_sales_eventId_createdAt_idx" ON "event_counter_sales"("eventId", "createdAt");

CREATE UNIQUE INDEX "event_counter_sales_soldByUserId_idempotencyKey_key" ON "event_counter_sales"("soldByUserId", "idempotencyKey");

ALTER TABLE "event_counter_sales" ADD CONSTRAINT "event_counter_sales_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "event_ticket_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "event_counter_sales" ADD CONSTRAINT "event_counter_sales_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "event_counter_sales" ADD CONSTRAINT "event_counter_sales_soldByUserId_fkey" FOREIGN KEY ("soldByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Selling at the counter is a permission of its own. People whose access was set one by one keep the list they were given,
-- so those who may already manage ticket types (and their prices) get it too, as their role would give them.
UPDATE "organizer_memberships"
   SET "customPermissions" = "customPermissions" || '["ticket:sell"]'::jsonb
 WHERE jsonb_typeof("customPermissions") = 'array'
   AND "customPermissions" @> '["ticketType:manage"]'::jsonb
   AND NOT "customPermissions" @> '["ticket:sell"]'::jsonb;
