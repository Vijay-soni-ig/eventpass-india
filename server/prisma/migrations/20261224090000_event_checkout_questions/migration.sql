-- Custom questions at checkout: what the organizer asks every buyer, and what each order answered.
CREATE TYPE "EventCheckoutQuestionType" AS ENUM ('TEXT', 'LONG_TEXT', 'CHOICE');

CREATE TABLE "event_checkout_questions" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "helpText" VARCHAR(300),
    "type" "EventCheckoutQuestionType" NOT NULL DEFAULT 'TEXT',
    "options" JSONB,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_checkout_questions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "event_checkout_answers" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "questionId" TEXT,
    "questionLabel" VARCHAR(200) NOT NULL,
    "answer" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_checkout_answers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "event_checkout_questions_eventId_archivedAt_position_idx" ON "event_checkout_questions"("eventId", "archivedAt", "position");
CREATE INDEX "event_checkout_answers_orderId_idx" ON "event_checkout_answers"("orderId");
CREATE UNIQUE INDEX "event_checkout_answers_orderId_questionId_key" ON "event_checkout_answers"("orderId", "questionId");

ALTER TABLE "event_checkout_questions" ADD CONSTRAINT "event_checkout_questions_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_checkout_answers" ADD CONSTRAINT "event_checkout_answers_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "event_ticket_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "event_checkout_answers" ADD CONSTRAINT "event_checkout_answers_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "event_checkout_questions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
