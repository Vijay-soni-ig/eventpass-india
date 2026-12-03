-- Event cancellation with automatic refunds and notices.
--
-- Purely additive: three enum values, three new enums and two new tables.
-- The new enum values are not used by any row in this migration (Postgres
-- refuses to use a value in the transaction that adds it).
--   * ExhibitionStatus.cancelled: an exhibition-linked event can now be cancelled;
--     it maps to EventStatus.CANCELLED (lib/eventMapping.ts).
--   * NotificationType.EVENT_CANCELLED_*: the in-app notices sent to ticket
--     holders, registrants and exhibitors.
--   * event_cancellations / event_cancellation_items: the background refund job
--     and its per-payment progress (lib/eventCancellation.ts).

-- CreateEnum
CREATE TYPE "EventCancellationStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED');

-- CreateEnum
CREATE TYPE "EventCancellationItemKind" AS ENUM ('EVENT_TICKET_ORDER', 'EXHIBITION_TICKET', 'STALL_BOOKING');

-- CreateEnum
CREATE TYPE "EventCancellationItemStatus" AS ENUM ('PENDING', 'REFUND_REQUESTED', 'FAILED', 'SKIPPED');

-- AlterEnum
ALTER TYPE "ExhibitionStatus" ADD VALUE 'cancelled';


ALTER TYPE "NotificationType" ADD VALUE 'EVENT_CANCELLED_ATTENDEE';
ALTER TYPE "NotificationType" ADD VALUE 'EVENT_CANCELLED_EXHIBITOR';

-- CreateTable
CREATE TABLE "event_cancellations" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "organizerId" TEXT NOT NULL,
    "requestedByUserId" TEXT,
    "reason" TEXT,
    "status" "EventCancellationStatus" NOT NULL DEFAULT 'QUEUED',
    "affectedParticipationIds" JSONB NOT NULL DEFAULT '[]',
    "noticesQueuedAt" TIMESTAMP(3),
    "leaseOwner" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "event_cancellations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_cancellation_items" (
    "id" TEXT NOT NULL,
    "cancellationId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "kind" "EventCancellationItemKind" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "status" "EventCancellationItemStatus" NOT NULL DEFAULT 'PENDING',
    "refundId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_cancellation_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_cancellations_eventId_key" ON "event_cancellations"("eventId");

-- CreateIndex
CREATE INDEX "event_cancellations_status_leaseUntil_idx" ON "event_cancellations"("status", "leaseUntil");

-- CreateIndex
CREATE INDEX "event_cancellations_organizerId_idx" ON "event_cancellations"("organizerId");

-- CreateIndex
CREATE INDEX "event_cancellation_items_cancellationId_status_idx" ON "event_cancellation_items"("cancellationId", "status");

-- CreateIndex
CREATE INDEX "event_cancellation_items_paymentId_idx" ON "event_cancellation_items"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "event_cancellation_items_cancellationId_paymentId_key" ON "event_cancellation_items"("cancellationId", "paymentId");

-- AddForeignKey
ALTER TABLE "event_cancellations" ADD CONSTRAINT "event_cancellations_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_cancellation_items" ADD CONSTRAINT "event_cancellation_items_cancellationId_fkey" FOREIGN KEY ("cancellationId") REFERENCES "event_cancellations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_cancellation_items" ADD CONSTRAINT "event_cancellation_items_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

