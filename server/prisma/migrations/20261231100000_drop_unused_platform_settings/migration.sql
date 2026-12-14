-- These three settings were stored but never read by anything: dates, currency and timezone are fixed in code.
ALTER TABLE "platform_settings" DROP COLUMN "defaultCurrency",
DROP COLUMN "defaultTimezone",
DROP COLUMN "dateFormat";
