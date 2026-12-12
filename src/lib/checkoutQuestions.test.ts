import { describe, expect, it } from "vitest";
import { answersPayload, buildQuestionPayload, firstUnanswered, parseOptions, type CheckoutQuestion } from "./checkoutQuestions";

const question = (over: Partial<CheckoutQuestion>): CheckoutQuestion => ({ id: "q1", label: "Company", helpText: null, type: "TEXT", options: null, required: false, position: 0, ...over });

describe("checkout questions", () => {
  it("finds the first required question left blank", () => {
    const questions = [question({ id: "a", required: false }), question({ id: "b", label: "Size", required: true }), question({ id: "c", required: true })];
    expect(firstUnanswered(questions, {})?.id).toBe("b");
    expect(firstUnanswered(questions, { b: "  " })?.id).toBe("b");
    expect(firstUnanswered(questions, { b: "M", c: "x" })).toBeNull();
  });

  it("sends only answered questions, trimmed", () => {
    const questions = [question({ id: "a" }), question({ id: "b" }), question({ id: "c" })];
    expect(answersPayload(questions, { a: "  Acme ", b: "   " })).toEqual([{ questionId: "a", answer: "Acme" }]);
  });

  it("reads one answer per line without blanks or repeats", () => {
    expect(parseOptions("S\n M \n\nS\nL")).toEqual(["S", "M", "L"]);
  });

  it("builds the organizer payload and says what is missing", () => {
    const base = { label: " T-shirt size ", helpText: "", type: "CHOICE" as const, optionsText: "S\nM", required: true };
    expect(buildQuestionPayload(base, false)).toEqual({ payload: { label: "T-shirt size", helpText: null, required: true, options: ["S", "M"], type: "CHOICE" } });
    expect(buildQuestionPayload(base, true)).toEqual({ payload: { label: "T-shirt size", helpText: null, required: true, options: ["S", "M"] } });
    expect(buildQuestionPayload({ ...base, label: " " }, false)).toEqual({ message: "Write the question buyers will see" });
    expect(buildQuestionPayload({ ...base, optionsText: "S" }, false)).toEqual({ message: "Add at least two answers, one per line" });
    expect(buildQuestionPayload({ ...base, type: "TEXT", optionsText: "" }, false)).toEqual({ payload: { label: "T-shirt size", helpText: null, required: true, type: "TEXT" } });
  });
});
