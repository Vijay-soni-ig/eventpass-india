-- Halls an organizer keeps to use for later events: the stage, the view from the seats and every seat, as one copy.
CREATE TABLE "saved_halls" (
    "id" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "seatCount" INTEGER NOT NULL,
    "bands" JSONB NOT NULL,
    "seats" JSONB NOT NULL,
    "layout" JSONB NOT NULL,
    "planUrl" TEXT,
    "photos" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_halls_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "saved_halls_organizerId_name_key" ON "saved_halls"("organizerId", "name");

ALTER TABLE "saved_halls" ADD CONSTRAINT "saved_halls_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
