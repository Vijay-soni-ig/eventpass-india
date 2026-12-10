-- "Pay the organizer directly" (UPI / bank). Additive only.
CREATE TABLE "organizer_direct_payment_settings" (
    "id" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "upiId" VARCHAR(100) NOT NULL,
    "payeeName" VARCHAR(100) NOT NULL,
    "instructions" VARCHAR(500),
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "organizer_direct_payment_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "organizer_direct_payment_settings_organizerId_key" ON "organizer_direct_payment_settings"("organizerId");

ALTER TABLE "organizer_direct_payment_settings" ADD CONSTRAINT "organizer_direct_payment_settings_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "organizers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
