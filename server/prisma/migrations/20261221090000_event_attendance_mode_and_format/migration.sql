-- Where an event happens (in person, online, hybrid) and its session style (Talk, Workshop...), a list platform admins manage.
-- CreateEnum
CREATE TYPE "EventAttendanceMode" AS ENUM ('IN_PERSON', 'ONLINE', 'HYBRID');

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "attendanceMode" "EventAttendanceMode" NOT NULL DEFAULT 'IN_PERSON',
ADD COLUMN     "formatId" TEXT;

-- CreateTable
CREATE TABLE "event_formats" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_formats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_formats_slug_key" ON "event_formats"("slug");

-- CreateIndex
CREATE INDEX "event_formats_active_sortOrder_idx" ON "event_formats"("active", "sortOrder");

-- CreateIndex
CREATE INDEX "events_formatId_idx" ON "events"("formatId");

-- CreateIndex
CREATE INDEX "events_attendanceMode_idx" ON "events"("attendanceMode");

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_formatId_fkey" FOREIGN KEY ("formatId") REFERENCES "event_formats"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Starter formats. Platform admins add, rename, reorder or archive them on the Event formats page.
-- Idempotent by slug. Existing events keep attendanceMode IN_PERSON and no format.
INSERT INTO "event_formats" ("id", "name", "slug", "active", "sortOrder", "createdAt", "updatedAt")
SELECT 'fmt_' || md5(v.slug), v.name, v.slug, true, v.sort_order, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES
  ('talk-or-seminar', 'Talk or Seminar', 10),
  ('panel-discussion', 'Panel Discussion', 20),
  ('workshop', 'Workshop', 30),
  ('class-or-course', 'Class or Course', 40),
  ('performance', 'Performance', 50),
  ('screening', 'Screening', 60),
  ('meetup', 'Meetup', 70),
  ('networking', 'Networking', 80),
  ('tour', 'Tour', 90),
  ('competition', 'Competition', 100),
  ('expo-or-fair', 'Expo or Fair', 110),
  ('party', 'Party', 120)
) AS v(slug, name, sort_order)
ON CONFLICT ("slug") DO NOTHING;
