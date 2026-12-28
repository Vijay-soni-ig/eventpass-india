-- Visitors change their own seat, and friends book seats together with a private link.
ALTER TABLE "event_seat_layouts"
  ADD COLUMN "seatChangesAllowed" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "seatChangeCutoffHours" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "friendBookingAllowed" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "event_seat_groups" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "startedByUserId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "keepUntil" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_seat_groups_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_seat_groups_token_key" ON "event_seat_groups"("token");
CREATE INDEX "event_seat_groups_eventId_startedByUserId_createdAt_idx" ON "event_seat_groups"("eventId", "startedByUserId", "createdAt");
CREATE INDEX "event_seat_groups_endedAt_expiresAt_idx" ON "event_seat_groups"("endedAt", "expiresAt");

ALTER TABLE "event_seat_groups" ADD CONSTRAINT "event_seat_groups_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_seat_groups" ADD CONSTRAINT "event_seat_groups_startedByUserId_fkey" FOREIGN KEY ("startedByUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "event_seats" ADD COLUMN "groupId" TEXT;
CREATE INDEX "event_seats_groupId_idx" ON "event_seats"("groupId");
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "event_seat_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;
