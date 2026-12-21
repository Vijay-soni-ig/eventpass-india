-- Super Admin announcements to all organizers or all exhibitors.
ALTER TYPE "NotificationType" ADD VALUE 'PLATFORM_ANNOUNCEMENT';

CREATE TABLE "platform_broadcasts" (
    "id" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "sent_by_user_id" TEXT NOT NULL,
    "recipient_count" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_broadcasts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "platform_broadcasts_audience_created_at_idx" ON "platform_broadcasts"("audience", "created_at");
