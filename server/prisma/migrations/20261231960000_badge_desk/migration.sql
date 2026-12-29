-- CreateTable
CREATE TABLE "event_badge_desks" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),

    CONSTRAINT "event_badge_desks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_badge_prints" (
    "eventTicketId" TEXT NOT NULL,
    "deskId" TEXT,
    "printedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_badge_prints_pkey" PRIMARY KEY ("eventTicketId")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_badge_desks_tokenHash_key" ON "event_badge_desks"("tokenHash");

-- CreateIndex
CREATE INDEX "event_badge_desks_eventId_idx" ON "event_badge_desks"("eventId");

-- CreateIndex
CREATE INDEX "event_badge_prints_deskId_idx" ON "event_badge_prints"("deskId");

-- AddForeignKey
ALTER TABLE "event_badge_desks" ADD CONSTRAINT "event_badge_desks_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_badge_prints" ADD CONSTRAINT "event_badge_prints_eventTicketId_fkey" FOREIGN KEY ("eventTicketId") REFERENCES "event_tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_badge_prints" ADD CONSTRAINT "event_badge_prints_deskId_fkey" FOREIGN KEY ("deskId") REFERENCES "event_badge_desks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
