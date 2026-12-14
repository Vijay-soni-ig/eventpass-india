-- Add-on pack prices, sizes and caps move out of code so platform admins can edit them.
-- Seeded with the approved pricing v2 list (the values addOns.ts used to hard-code).
CREATE TABLE "add_on_rates" (
    "id" TEXT NOT NULL,
    "planCode" TEXT NOT NULL,
    "kind" "AddOnKind" NOT NULL,
    "packSize" INTEGER NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "maxTotal" INTEGER,
    "maxPacks" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByUserId" TEXT,

    CONSTRAINT "add_on_rates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "add_on_rates_planCode_kind_key" ON "add_on_rates"("planCode", "kind");

INSERT INTO "add_on_rates" ("id", "planCode", "kind", "packSize", "price", "maxTotal", "maxPacks", "updatedAt") VALUES
    ('rate-free-attendees', 'free', 'ATTENDEES', 250, 1499.00, NULL, 1, '2026-12-14 00:00:00'),
    ('rate-free-stalls', 'free', 'STALLS', 10, 1999.00, NULL, 1, '2026-12-14 00:00:00'),
    ('rate-free-seat', 'free', 'SEAT', 1, 499.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-events_monthly-attendees', 'events_monthly', 'ATTENDEES', 500, 999.00, 2000, NULL, '2026-12-14 00:00:00'),
    ('rate-events_monthly-seat', 'events_monthly', 'SEAT', 1, 499.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-events_yearly-attendees', 'events_yearly', 'ATTENDEES', 500, 999.00, 2000, NULL, '2026-12-14 00:00:00'),
    ('rate-events_yearly-seat', 'events_yearly', 'SEAT', 1, 499.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-basic-attendees', 'basic', 'ATTENDEES', 500, 2499.00, 2000, NULL, '2026-12-14 00:00:00'),
    ('rate-basic-stalls', 'basic', 'STALLS', 25, 2999.00, 100, NULL, '2026-12-14 00:00:00'),
    ('rate-basic-seat', 'basic', 'SEAT', 1, 499.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-starter-attendees', 'starter', 'ATTENDEES', 500, 2499.00, 5000, NULL, '2026-12-14 00:00:00'),
    ('rate-starter-stalls', 'starter', 'STALLS', 25, 3999.00, 250, NULL, '2026-12-14 00:00:00'),
    ('rate-starter-seat', 'starter', 'SEAT', 1, 499.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-growth-attendees', 'growth', 'ATTENDEES', 2500, 7499.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-growth-stalls', 'growth', 'STALLS', 50, 5999.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-growth-seat', 'growth', 'SEAT', 1, 499.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-growth_annual-attendees', 'growth_annual', 'ATTENDEES', 2500, 7499.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-growth_annual-stalls', 'growth_annual', 'STALLS', 50, 5999.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-growth_annual-seat', 'growth_annual', 'SEAT', 1, 499.00, NULL, NULL, '2026-12-14 00:00:00'),
    ('rate-growth_annual-annual_event', 'growth_annual', 'ANNUAL_EVENT', 1, 9999.00, NULL, NULL, '2026-12-14 00:00:00');
