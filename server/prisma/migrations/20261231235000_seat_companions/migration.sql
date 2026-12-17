ALTER TABLE "event_seats" ADD COLUMN "companionOfSeatId" TEXT;
CREATE INDEX "event_seats_companionOfSeatId_idx" ON "event_seats"("companionOfSeatId");
ALTER TABLE "event_seats" ADD CONSTRAINT "event_seats_companionOfSeatId_fkey" FOREIGN KEY ("companionOfSeatId") REFERENCES "event_seats"("id") ON DELETE SET NULL ON UPDATE CASCADE;
