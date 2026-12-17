-- AlterTable
ALTER TABLE "event_ticket_types" ADD COLUMN "accessZones" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "event_ticket_check_ins" ADD COLUMN "zone" TEXT;
