import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MAX_LONG_ANSWER, MAX_SHORT_ANSWER, type CheckoutQuestion } from "@/lib/checkoutQuestions";

/** The organizer's extra checkout questions, shown with the buyer's own details. Optional ones say so. */
export function CheckoutQuestionFields({ questions, answers, onChange, disabled }: {
  questions: CheckoutQuestion[];
  answers: Record<string, string>;
  onChange: (questionId: string, answer: string) => void;
  disabled?: boolean;
}) {
  if (questions.length === 0) return null;
  return (
    <div className="space-y-4" data-testid="checkout-questions">
      {questions.map((question) => {
        const id = `checkout-question-${question.id}`;
        const helpId = question.helpText ? `${id}-help` : undefined;
        const value = answers[question.id] ?? "";
        return (
          <div key={question.id}>
            <Label htmlFor={id}>{question.label}{!question.required && <span className="text-muted-foreground"> (optional)</span>}</Label>
            {question.type === "CHOICE" ? (
              <select
                id={id}
                className="mt-2 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={value}
                onChange={(event) => onChange(question.id, event.target.value)}
                disabled={disabled}
                required={question.required}
                aria-describedby={helpId}
              >
                <option value="">Choose one</option>
                {(question.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            ) : question.type === "LONG_TEXT" ? (
              <Textarea id={id} className="mt-2" rows={3} value={value} onChange={(event) => onChange(question.id, event.target.value)} maxLength={MAX_LONG_ANSWER} disabled={disabled} required={question.required} aria-describedby={helpId} />
            ) : (
              <Input id={id} className="mt-2" value={value} onChange={(event) => onChange(question.id, event.target.value)} maxLength={MAX_SHORT_ANSWER} disabled={disabled} required={question.required} aria-describedby={helpId} />
            )}
            {question.helpText && <p id={helpId} className="mt-1 text-xs text-muted-foreground">{question.helpText}</p>}
          </div>
        );
      })}
    </div>
  );
}
