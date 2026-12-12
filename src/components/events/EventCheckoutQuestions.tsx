import { useState } from "react";
import { ArrowDown, ArrowUp, Download, MessageSquareText, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { downloadCheckoutAnswers, useCheckoutQuestionMutations, useEventCheckoutQuestions } from "@/hooks/useEventCheckoutQuestions";
import { ApiError } from "@/lib/apiClient";
import { QUESTION_TYPE_LABEL, buildQuestionPayload, type CheckoutQuestion, type CheckoutQuestionType, type QuestionFormInput } from "@/lib/checkoutQuestions";

const EMPTY: QuestionFormInput = { label: "", helpText: "", type: "TEXT", optionsText: "", required: false };

/**
 * Extra questions asked of every buyer at checkout (company name, t-shirt size...). One set of
 * answers per order. Questions buyers already answered are archived when removed, so their
 * answers stay in the download.
 */
export default function EventCheckoutQuestions({ eventId, canEdit }: { eventId: string; canEdit: boolean }) {
  const query = useEventCheckoutQuestions(eventId);
  const { create, update, remove, reorder } = useCheckoutQuestionMutations(eventId);
  const [form, setForm] = useState<QuestionFormInput>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const questions = query.data?.questions ?? [];
  const max = query.data?.max ?? 10;
  const answeredOrders = query.data?.answeredOrders ?? 0;
  const moduleOff = query.error instanceof ApiError && query.error.status === 409;
  const formOpen = adding || editingId !== null;
  const saving = create.isPending || update.isPending;

  const closeForm = () => { setAdding(false); setEditingId(null); setForm(EMPTY); setError(null); };
  const startEdit = (question: CheckoutQuestion) => {
    setAdding(false);
    setEditingId(question.id);
    setError(null);
    setForm({ label: question.label, helpText: question.helpText ?? "", type: question.type, optionsText: (question.options ?? []).join("\n"), required: question.required });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const built = buildQuestionPayload(form, editingId !== null);
    if ("message" in built) { setError(built.message); return; }
    setError(null);
    try {
      if (editingId) await update.mutateAsync({ id: editingId, ...built.payload });
      else await create.mutateAsync(built.payload);
      toast.success(editingId ? "Question updated" : "Question added");
      closeForm();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "The question could not be saved");
    }
  };

  const move = async (index: number, direction: -1 | 1) => {
    const ids = questions.map((question) => question.id);
    const target = index + direction;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    try { await reorder.mutateAsync(ids); } catch (err) { toast.error("Could not reorder", { description: err instanceof ApiError ? err.message : undefined }); }
  };

  const removeQuestion = async (question: CheckoutQuestion) => {
    try {
      const { result } = await remove.mutateAsync(question.id);
      toast.success(result === "archived" ? "Question removed. Buyers' earlier answers stay in the download." : "Question removed");
      if (editingId === question.id) closeForm();
    } catch (err) {
      toast.error("Could not remove the question", { description: err instanceof ApiError ? err.message : undefined });
    }
  };

  const download = async () => {
    setDownloading(true);
    try { await downloadCheckoutAnswers(eventId); } catch (err) { toast.error("Could not download the answers", { description: err instanceof ApiError ? err.message : undefined }); } finally { setDownloading(false); }
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="flex items-center gap-2 text-lg"><MessageSquareText className="h-4 w-4" aria-hidden="true" />Checkout questions</CardTitle>
        <div className="flex items-center gap-2">
          {answeredOrders > 0 && <Button variant="outline" size="sm" onClick={download} disabled={downloading}><Download className="mr-2 h-4 w-4" aria-hidden="true" />{downloading ? "Preparing…" : "Download answers"}</Button>}
          {canEdit && !formOpen && !moduleOff && questions.length < max && <Button variant="outline" size="sm" onClick={() => { setAdding(true); setError(null); }}>Add question</Button>}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {formOpen && canEdit && (
          <form onSubmit={submit} className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2" noValidate>
            <div className="sm:col-span-2">
              <Label htmlFor="question-label">Question</Label>
              <Input id="question-label" className="mt-2" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} maxLength={200} placeholder="Company name" autoComplete="off" />
            </div>
            <div>
              <Label htmlFor="question-type">Answer type</Label>
              <select id="question-type" className="mt-2 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.type} disabled={editingId !== null} onChange={(e) => setForm({ ...form, type: e.target.value as CheckoutQuestionType })}>
                {(Object.keys(QUESTION_TYPE_LABEL) as CheckoutQuestionType[]).map((type) => <option key={type} value={type}>{QUESTION_TYPE_LABEL[type]}</option>)}
              </select>
              {editingId !== null && <p className="mt-1 text-xs text-muted-foreground">The answer type cannot change once the question exists. Remove it and add a new one instead.</p>}
            </div>
            <div className="flex items-center gap-3 self-end pb-2">
              <Switch id="question-required" checked={form.required} onCheckedChange={(checked) => setForm({ ...form, required: checked })} aria-label="Buyers must answer" />
              <Label htmlFor="question-required">Buyers must answer</Label>
            </div>
            {form.type === "CHOICE" && (
              <div className="sm:col-span-2">
                <Label htmlFor="question-options">Answers to choose from <span className="text-muted-foreground">(one per line)</span></Label>
                <Textarea id="question-options" className="mt-2" rows={4} value={form.optionsText} onChange={(e) => setForm({ ...form, optionsText: e.target.value })} placeholder={"S\nM\nL\nXL"} />
              </div>
            )}
            <div className="sm:col-span-2">
              <Label htmlFor="question-help">Hint <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="question-help" className="mt-2" value={form.helpText} onChange={(e) => setForm({ ...form, helpText: e.target.value })} maxLength={300} placeholder="As you want it on your badge" />
            </div>
            {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={saving}>{saving ? "Saving…" : editingId ? "Save question" : "Add question"}</Button>
              <Button type="button" variant="ghost" onClick={closeForm} disabled={saving}>Cancel</Button>
            </div>
          </form>
        )}
        {query.isLoading ? <LoadingState label="Loading checkout questions..." />
          : moduleOff ? <p className="text-sm text-muted-foreground">Checkout questions need the Ticketing module. Turn it on for this event to ask buyers anything.</p>
          : query.isError ? <ErrorState title="Couldn't load checkout questions" onRetry={() => query.refetch()} />
          : questions.length === 0 ? <p className="text-sm text-muted-foreground">Buyers are only asked for their name, email and phone. Add a question to also collect things like a company name or a t-shirt size.</p>
          : (
            <ul className="divide-y rounded-lg border">
              {questions.map((question, index) => (
                <li key={question.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2"><span className="font-medium">{question.label}</span><Badge variant={question.required ? "default" : "secondary"}>{question.required ? "Required" : "Optional"}</Badge></p>
                    <p className="text-sm text-muted-foreground">{QUESTION_TYPE_LABEL[question.type]}{question.options ? `: ${question.options.join(", ")}` : ""}</p>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="icon" aria-label={`Move "${question.label}" up`} disabled={index === 0 || reorder.isPending} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Move "${question.label}" down`} disabled={index === questions.length - 1 || reorder.isPending} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Edit "${question.label}"`} onClick={() => startEdit(question)}><Pencil className="h-4 w-4" /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Remove "${question.label}"`} disabled={remove.isPending} onClick={() => removeQuestion(question)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
      </CardContent>
    </Card>
  );
}
