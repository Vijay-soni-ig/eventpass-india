-- Launch offers move out of code so platform admins can edit them. Seeded with the
-- offers decided on 2026-12-03 (the values planPurchase.ts used to hard-code).
CREATE TABLE "launch_offer_settings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "foundingEnabled" BOOLEAN NOT NULL DEFAULT true,
    "foundingSlotLimit" INTEGER NOT NULL DEFAULT 50,
    "foundingDiscountPercent" INTEGER NOT NULL DEFAULT 50,
    "foundingDiscountMonths" INTEGER NOT NULL DEFAULT 24,
    "firstGrowthFree" BOOLEAN NOT NULL DEFAULT true,
    "annualLaunchPrice" DECIMAL(10,2),
    "annualLaunchDeadline" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByUserId" TEXT,

    CONSTRAINT "launch_offer_settings_pkey" PRIMARY KEY ("id")
);

INSERT INTO "launch_offer_settings" ("id", "annualLaunchPrice", "annualLaunchDeadline", "updatedAt")
VALUES ('singleton', 99000.00, '2027-03-31 18:29:59.999', '2026-12-14 00:00:00');
