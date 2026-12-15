-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_WAITLIST_SPOT';

-- CreateTable
CREATE TABLE "event_ticket_waitlist" (
    "id" TEXT NOT NULL,
    "eventTicketTypeId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "event_ticket_waitlist_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_ticket_waitlist_eventTicketTypeId_notifiedAt_createdA_idx" ON "event_ticket_waitlist"("eventTicketTypeId", "notifiedAt", "createdAt");

-- CreateIndex
CREATE INDEX "event_ticket_waitlist_eventId_idx" ON "event_ticket_waitlist"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "event_ticket_waitlist_eventTicketTypeId_userId_key" ON "event_ticket_waitlist"("eventTicketTypeId", "userId");

-- AddForeignKey
ALTER TABLE "event_ticket_waitlist" ADD CONSTRAINT "event_ticket_waitlist_eventTicketTypeId_fkey" FOREIGN KEY ("eventTicketTypeId") REFERENCES "event_ticket_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_ticket_waitlist" ADD CONSTRAINT "event_ticket_waitlist_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_ticket_waitlist" ADD CONSTRAINT "event_ticket_waitlist_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

