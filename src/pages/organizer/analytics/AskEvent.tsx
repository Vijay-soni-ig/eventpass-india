import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Loader2 } from "lucide-react";
import { ColumnBars } from "@/components/organizer/ColumnBars";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Textarea } from "@/components/ui/textarea";
import { useAskEvent, useOrganizerAi, type AskInput } from "@/hooks/organizer/useAskEvent";
import { useAuth } from "@/hooks/useAuth";
import { askBarName, askBest, askLabel, askNumber, askScope, askValue, type AskAnswer, type AskChart } from "@/lib/askEvent";
import { formatShortDate } from "@/lib/dateFormat";

const MAX_LETTERS = 300;
const EXAMPLES = ["How many tickets did we sell this week?", "Which stalls are still free?", "How much money came in last month?", "Which exhibitor got the most leads?"];

interface Turn { id: number; question: string; answer: AskAnswer }
/** Kept while the site is open, so that coming back from a report shows the answers again. Never saved. */
let kept: { userId: string; turns: Turn[] } | null = null;

function Chart({ chart, label }: { chart: AskChart; label: string }) {
  if (chart.kind === "days" || chart.kind === "months") {
    return <ColumnBars label={label} summary={askBest(chart) ?? undefined} rows={chart.rows.map((row) => ({ name: askBarName(chart.kind, row.label), value: row.value, text: askValue(row.value, chart.unit) }))} />;
  }
  const max = Math.max(1, ...chart.rows.map((row) => row.value));
  return (
    <div>
      <ul className="space-y-3" aria-label={label}>
        {chart.rows.map((row) => (
          <li key={row.label}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 break-words">{askBarName(chart.kind, row.label)}</span>
              <span className="font-medium">{askValue(row.value, chart.unit)}</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-secondary" aria-hidden="true"><div className="h-2 rounded-full bg-primary/70" style={{ width: `${Math.max(2, (row.value / max) * 100)}%` }} /></div>
          </li>
        ))}
      </ul>
      {chart.more > 0 && <p className="mt-3 text-sm text-muted-foreground">and {chart.more} more</p>}
    </div>
  );
}

function Answer({ answer, onPick, busy }: { answer: AskAnswer; onPick: (event: string, choice: unknown) => void; busy: boolean }) {
  if (answer.kind === "answer") {
    return (
      <div className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5">
        <div>
          <p><span className="font-display text-3xl font-bold">{askValue(answer.main.value, answer.main.unit)}</span> <span className="font-medium">{askLabel(answer.main)}</span></p>
          <p className="mt-1 text-sm text-muted-foreground">{askScope(answer)}</p>
          {answer.others.length > 0 && <p className="mt-1 text-sm text-muted-foreground">{answer.others.map(askNumber).join(" · ")}</p>}
          {answer.datesLeftOut && <p className="mt-1 text-sm text-muted-foreground">This is the total up to now. This report cannot be split by date.</p>}
        </div>
        {answer.chart && <Chart chart={answer.chart} label={answer.main.label} />}
        <Link to={answer.report.path} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">See it in {answer.report.label}<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </div>
    );
  }
  if (answer.kind === "which_event") {
    return (
      <div className="space-y-3">
        <p className="font-medium">Which event do you mean?</p>
        <ul className="space-y-2">
          {answer.events.map((event) => (
            <li key={event.value}>
              <Button type="button" variant="outline" disabled={busy} className="h-auto min-h-11 w-full flex-wrap justify-between gap-x-3 whitespace-normal text-left font-normal" onClick={() => onPick(event.value, answer.choice)}>
                <span>{event.name}</span>
                {event.startDate && <span className="text-sm text-muted-foreground">{formatShortDate(event.startDate)}</span>}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  if (answer.kind === "analytics_off") {
    return <p>Analytics is turned off for this event. <Link to={answer.path} className="font-medium text-primary hover:underline">Open event settings</Link></p>;
  }
  if (answer.kind === "no_permission") return <p>You do not have access to {answer.what}. Ask the owner of your team.</p>;
  if (answer.kind === "no_event") return <p>You have no event that this fits yet.</p>;
  return <p>I can only answer with numbers from your reports: tickets, arrivals, money, stalls, exhibitors, leads, registrations and sales links.</p>;
}

/** Questions about your own events, answered with the numbers of the report pages. */
export default function AskEvent() {
  const { user } = useAuth();
  const { data, isLoading, isError, refetch } = useOrganizerAi();
  const ask = useAskEvent();
  const [question, setQuestion] = useState("");
  const [turns, setTurns] = useState<Turn[]>(() => (kept && kept.userId === user?.id ? kept.turns : []));
  const last = useRef<HTMLLIElement>(null);
  const waiting = ask.isPending && !("choice" in ask.variables) ? ask.variables.question : null;

  useEffect(() => {
    if (user) kept = { userId: user.id, turns };
  }, [user, turns]);

  const send = (input: AskInput, replace?: number) => {
    if (input.question.length < 2 || ask.isPending) return;
    ask.mutate(input, {
      onSuccess: (answer) => {
        setTurns((all) => (replace ? all.map((turn) => (turn.id === replace ? { ...turn, answer } : turn)) : [...all, { id: Date.now(), question: input.question, answer }]));
        if (replace) return;
        setQuestion((now) => (now.trim() === input.question ? "" : now));
        requestAnimationFrame(() => last.current?.scrollIntoView({ block: "start" }));
      },
    });
  };
  const askNew = (text: string) => send({ question: text.trim(), earlier: turns[turns.length - 1]?.question });

  if (isLoading) return <LoadingState label="Opening..." />;
  if (isError) return <ErrorState title="Couldn't open this page" description="Please try again." onRetry={() => refetch()} />;
  if (!data?.ask && turns.length === 0) {
    return <EmptyState title="Asking is switched off right now" description="Your reports have every number." action={<Button asChild><Link to="/organizer/event-analytics">Open event analytics</Link></Button>} />;
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title="Ask your event" description="Ask in your own words. The numbers come from your reports." />

      {turns.length > 0 && (
        <ol className="space-y-8" aria-label="Questions and answers">
          {turns.map((turn, i) => (
            <li key={turn.id} ref={i === turns.length - 1 ? last : undefined} className="scroll-mt-20 space-y-3">
              <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary/10 px-4 py-2.5">{turn.question}</p>
              <Answer answer={turn.answer} busy={ask.isPending} onPick={(event, choice) => send({ question: turn.question, choice, event }, turn.id)} />
            </li>
          ))}
        </ol>
      )}
      {waiting && <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary/10 px-4 py-2.5">{waiting}</p>}
      <p role="status" className="sr-only">{ask.isPending ? "Looking it up" : turns.length > 0 ? "Answer ready" : ""}</p>

      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); askNew(question); }}>
        <Textarea
          aria-label="Your question"
          rows={2}
          maxLength={MAX_LETTERS}
          className="resize-none text-base"
          placeholder={turns.length > 0 ? "Ask something else" : "What do you want to know?"}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, as in any chat. While a Hindi or Gujarati keyboard is still building a letter it must not.
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              askNew(question);
            }
          }}
        />
        <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={question.trim().length < 2 || ask.isPending}>
          {ask.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          {ask.isPending ? "Looking it up" : "Ask"}
        </Button>
        {ask.isError && <p role="alert" className="text-sm text-destructive">{ask.error.message}</p>}
      </form>

      {turns.length === 0 && !waiting && (
        <div>
          <h2 className="text-sm font-medium text-muted-foreground">For example</h2>
          <ul className="mt-2 space-y-2">
            {EXAMPLES.map((example) => (
              <li key={example}><Button type="button" variant="outline" className="h-auto min-h-11 w-full justify-start whitespace-normal text-left font-normal" onClick={() => { setQuestion(example); askNew(example); }}>{example}</Button></li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-sm text-muted-foreground">An AI service reads your question to find the right report. It does not see your numbers or your visitors.</p>
    </div>
  );
}
