-- CreateEnum
CREATE TYPE "RegistrationReportFrequency" AS ENUM ('DAILY', 'WEEKLY');

-- CreateTable
CREATE TABLE "event_registration_report_schedules" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "frequency" "RegistrationReportFrequency" NOT NULL DEFAULT 'DAILY',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "lastSentAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_registration_report_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_registration_report_schedules_enabled_nextRunAt_idx" ON "event_registration_report_schedules"("enabled", "nextRunAt");

-- CreateIndex
CREATE UNIQUE INDEX "event_registration_report_schedules_eventId_userId_key" ON "event_registration_report_schedules"("eventId", "userId");

-- AddForeignKey
ALTER TABLE "event_registration_report_schedules" ADD CONSTRAINT "event_registration_report_schedules_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_registration_report_schedules" ADD CONSTRAINT "event_registration_report_schedules_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
