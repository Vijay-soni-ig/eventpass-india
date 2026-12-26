-- AlterTable
ALTER TABLE "event_feedback" ADD COLUMN     "removed_at" TIMESTAMP(3),
ADD COLUMN     "replied_at" TIMESTAMP(3),
ADD COLUMN     "reply" VARCHAR(500);

-- CreateTable
CREATE TABLE "event_feedback_reports" (
    "id" TEXT NOT NULL,
    "feedback_id" TEXT NOT NULL,
    "reporter_id" TEXT NOT NULL,
    "reason" VARCHAR(40) NOT NULL,
    "details" VARCHAR(1000),
    "outcome" VARCHAR(20),
    "resolved_at" TIMESTAMP(3),
    "resolved_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_feedback_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_feedback_reports_resolved_at_created_at_idx" ON "event_feedback_reports"("resolved_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "event_feedback_reports_feedback_id_reporter_id_key" ON "event_feedback_reports"("feedback_id", "reporter_id");

-- AddForeignKey
ALTER TABLE "event_feedback_reports" ADD CONSTRAINT "event_feedback_reports_feedback_id_fkey" FOREIGN KEY ("feedback_id") REFERENCES "event_feedback"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_feedback_reports" ADD CONSTRAINT "event_feedback_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

