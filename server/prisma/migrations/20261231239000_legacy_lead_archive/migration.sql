-- CreateTable
CREATE TABLE "legacy_lead_archive" (
    "id" TEXT NOT NULL,
    "event_lead_id" TEXT NOT NULL,
    "created_event_lead" BOOLEAN NOT NULL,
    "lead" JSONB NOT NULL,
    "archived_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legacy_lead_archive_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "legacy_lead_archive_event_lead_id_idx" ON "legacy_lead_archive"("event_lead_id");
