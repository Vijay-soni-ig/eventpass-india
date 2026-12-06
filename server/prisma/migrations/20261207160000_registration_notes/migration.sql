-- CreateTable
CREATE TABLE "event_registration_notes" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_registration_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_registration_notes_registrationId_key" ON "event_registration_notes"("registrationId");

-- AddForeignKey
ALTER TABLE "event_registration_notes" ADD CONSTRAINT "event_registration_notes_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "event_registrations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
