-- Office address and Grievance Officer for the Contact, Privacy and Terms pages
-- (Super Admin > Settings). NULL = not published; the pages never show placeholders.
ALTER TABLE "platform_settings" ADD COLUMN "supportAddress" TEXT;
ALTER TABLE "platform_settings" ADD COLUMN "grievanceOfficerName" TEXT;
ALTER TABLE "platform_settings" ADD COLUMN "grievanceOfficerEmail" TEXT;
