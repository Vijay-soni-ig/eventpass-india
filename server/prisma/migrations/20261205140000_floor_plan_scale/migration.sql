-- Real plan scale: metres per canvas unit (null = not calibrated).
ALTER TABLE "floor_plans" ADD COLUMN "scaleMetresPerUnit" DECIMAL(12,6);
ALTER TABLE "floor_plans" ADD CONSTRAINT "floor_plans_scale_positive_check" CHECK ("scaleMetresPerUnit" IS NULL OR "scaleMetresPerUnit" > 0);
