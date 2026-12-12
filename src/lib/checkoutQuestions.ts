/** A question the organizer asks every buyer at checkout, as the buyer and the organizer screen both see it. */
export type CheckoutQuestionType = "TEXT" | "LONG_TEXT" | "CHOICE";

export type CheckoutQuestion = {
  id: string;
  label: string;
  helpText: string | null;
  type: CheckoutQuestionType;
  options: string[] | null;
  required: boolean;
  position: number;
};

export const QUESTION_TYPE_LABEL: Record<CheckoutQuestionType, string> = {
  TEXT: "Short answer",
  LONG_TEXT: "Long answer",
  CHOICE: "Pick one",
};

export const MAX_SHORT_ANSWER = 200;
export const MAX_LONG_ANSWER = 1000;

/** The first required question the buyer has not answered yet, or null when the form is complete. */
export function firstUnanswered(questions: CheckoutQuestion[], answers: Record<string, string>): CheckoutQuestion | null {
  return questions.find((question) => question.required && !(answers[question.id] ?? "").trim()) ?? null;
}

/** Only questions that were answered go to the server, trimmed. */
export function answersPayload(questions: CheckoutQuestion[], answers: Record<string, string>): Array<{ questionId: string; answer: string }> {
  return questions
    .map((question) => ({ questionId: question.id, answer: (answers[question.id] ?? "").trim() }))
    .filter((item) => item.answer.length > 0);
}

/** The organizer types one answer per line; blanks and repeats are dropped. */
export function parseOptions(text: string): string[] {
  return [...new Set(text.split("\n").map((line) => line.trim()).filter(Boolean))];
}

export type QuestionFormInput = { label: string; helpText: string; type: CheckoutQuestionType; optionsText: string; required: boolean };

export function buildQuestionPayload(form: QuestionFormInput, editing: boolean): { payload: Record<string, unknown> } | { message: string } {
  const label = form.label.trim();
  if (!label) return { message: "Write the question buyers will see" };
  const payload: Record<string, unknown> = { label, helpText: form.helpText.trim() || null, required: form.required };
  if (form.type === "CHOICE") {
    const options = parseOptions(form.optionsText);
    if (options.length < 2) return { message: "Add at least two answers, one per line" };
    if (options.some((option) => option.length > 100)) return { message: "Each answer can be at most 100 characters" };
    payload.options = options;
  }
  if (!editing) payload.type = form.type;
  return { payload };
}
