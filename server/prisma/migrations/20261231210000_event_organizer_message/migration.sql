-- CreateTable
CREATE TABLE "event_organizer_messages" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "sentById" TEXT,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "recipientCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_organizer_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_organizer_messages_eventId_createdAt_idx" ON "event_organizer_messages"("eventId", "createdAt");

-- AddForeignKey
ALTER TABLE "event_organizer_messages" ADD CONSTRAINT "event_organizer_messages_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_organizer_messages" ADD CONSTRAINT "event_organizer_messages_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
