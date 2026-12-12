import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

/**
 * Extra questions an organizer asks every buyer at checkout (company name,
 * t-shirt size, dietary needs...). One set of answers per order: an order has
 * one buyer's details, so the questions are about the buyer, not each ticket.
 */

export const MAX_CHECKOUT_QUESTIONS = 10;
export const MAX_CHOICE_OPTIONS = 20;
const SHORT_ANSWER_MAX = 200;
const LONG_ANSWER_MAX = 1000;

type Db = PrismaClient | Prisma.TransactionClient;

export type CheckoutQuestionView = {
  id: string;
  label: string;
  helpText: string | null;
  type: "TEXT" | "LONG_TEXT" | "CHOICE";
  options: string[] | null;
  required: boolean;
  position: number;
};

export const questionFieldsSchema = z.object({
  label: z.string().trim().min(1, "Write the question").max(200),
  helpText: z.string().trim().max(300).nullable().optional(),
  type: z.enum(["TEXT", "LONG_TEXT", "CHOICE"]),
  options: z.array(z.string().max(100)).max(MAX_CHOICE_OPTIONS).optional(),
  required: z.boolean().default(false),
});

/** The options of a CHOICE question: at least two, no repeats. Other types keep none. */
export function cleanOptions(type: string, options: string[] | undefined): string[] | null | "invalid" {
  if (type !== "CHOICE") return null;
  const unique = [...new Set((options ?? []).map((option) => option.trim()).filter(Boolean))];
  return unique.length >= 2 ? unique : "invalid";
}

function optionsOf(value: Prisma.JsonValue | null): string[] | null {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : null;
}

export function toQuestionView(row: { id: string; label: string; helpText: string | null; type: CheckoutQuestionView["type"]; options: Prisma.JsonValue | null; required: boolean; position: number }): CheckoutQuestionView {
  return { id: row.id, label: row.label, helpText: row.helpText, type: row.type, options: optionsOf(row.options), required: row.required, position: row.position };
}

/** What a buyer sees at checkout: the live questions in the organizer's order. */
export async function listCheckoutQuestions(db: Db, eventId: string): Promise<CheckoutQuestionView[]> {
  const rows = await db.eventCheckoutQuestion.findMany({
    where: { eventId, archivedAt: null },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toQuestionView);
}

export const submittedAnswersSchema = z.array(z.object({
  questionId: z.string().uuid(),
  answer: z.string().max(LONG_ANSWER_MAX + 200),
})).max(MAX_CHECKOUT_QUESTIONS);

export class CheckoutAnswerError extends Error {
  readonly code = "CHECKOUT_QUESTION_INVALID";
}

export type CleanAnswer = { questionId: string; questionLabel: string; answer: string };

/**
 * Checks what the buyer answered against the live questions. A required question
 * must be answered, a choice must be one of the options, and answers have a length
 * limit. Answers to questions that no longer exist (the organizer removed one while
 * the buyer was filling the form) are dropped rather than failing the purchase.
 */
export function cleanAnswers(questions: CheckoutQuestionView[], submitted: Array<{ questionId: string; answer: string }> | undefined): CleanAnswer[] {
  const byQuestion = new Map((submitted ?? []).map((item) => [item.questionId, item.answer.trim()]));
  const cleaned: CleanAnswer[] = [];
  for (const question of questions) {
    const answer = byQuestion.get(question.id) ?? "";
    if (!answer) {
      if (question.required) throw new CheckoutAnswerError(`Please answer: ${question.label}`);
      continue;
    }
    const limit = question.type === "LONG_TEXT" ? LONG_ANSWER_MAX : SHORT_ANSWER_MAX;
    if (answer.length > limit) throw new CheckoutAnswerError(`"${question.label}" can be at most ${limit} characters`);
    if (question.type === "CHOICE" && !(question.options ?? []).includes(answer)) {
      throw new CheckoutAnswerError(`Choose one of the listed answers for: ${question.label}`);
    }
    cleaned.push({ questionId: question.id, questionLabel: question.label, answer });
  }
  return cleaned;
}
