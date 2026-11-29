-- Configurable public contact details (Super Admin > Settings). NULL = not published.
ALTER TABLE "platform_settings" ADD COLUMN "supportPhone" TEXT;
ALTER TABLE "platform_settings" ADD COLUMN "supportHours" TEXT;
