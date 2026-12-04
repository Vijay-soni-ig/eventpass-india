-- Floor plan background display settings (presentation only).
ALTER TABLE "floor_plans" ADD COLUMN "backgroundOpacity" INTEGER NOT NULL DEFAULT 100;
ALTER TABLE "floor_plans" ADD COLUMN "backgroundBrightness" INTEGER NOT NULL DEFAULT 100;
ALTER TABLE "floor_plans" ADD COLUMN "backgroundFit" TEXT NOT NULL DEFAULT 'contain';
ALTER TABLE "floor_plans" ADD CONSTRAINT "floor_plans_background_opacity_check" CHECK ("backgroundOpacity" BETWEEN 5 AND 100);
ALTER TABLE "floor_plans" ADD CONSTRAINT "floor_plans_background_brightness_check" CHECK ("backgroundBrightness" BETWEEN 40 AND 160);
ALTER TABLE "floor_plans" ADD CONSTRAINT "floor_plans_background_fit_check" CHECK ("backgroundFit" IN ('contain', 'cover', 'stretch'));
