import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronRight, Loader2 } from "lucide-react";
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import SeoHead from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { HELP_ARTICLES, helpArticlePath } from "@/content/help";
import { useAskAssistant, useAssistantAvailable } from "@/hooks/useAssistant";
import { useAuth } from "@/hooks/useAuth";
import { ASSISTANT_WORDS, assistantDates, headline, priceRange, searchedFor, ticketWords, type AssistantAnswer } from "@/lib/assistantWords";

const MAX_LETTERS = 300;
/** Earlier questions sent along, so "and in Surat?" is understood. */
const EARLIER = 3;
const EXAMPLES = [
  { lang: "en", text: "A 3x3 stall in Surat under ₹40,000" },
  { lang: "hi", text: "अगले महीने गुजरात में कौन से एक्सपो हैं?" },
  { lang: "gu", text: "પેકેજિંગ મશીન ક્યાં જોવા મળશે?" },
];
const OTHER_HELP: Record<string, { title: string; to: string }> = {
  "my-tickets": { title: "My tickets", to: "/my-tickets" },
  refunds: { title: "Refund policy", to: "/refund-policy" },
  "contact-support": { title: "Contact us", to: "/contact" },
  "organize-an-event": { title: "For organizers", to: "/organizers" },
  pricing: { title: "Pricing", to: "/pricing" },
};

interface Turn { id: number; question: string; answer: AssistantAnswer }
/** Kept while the site is open, so that coming back from an expo shows the answers again. Never saved, and only for the person who asked. */
let kept: { userId: string; turns: Turn[] } | null = null;

function AnswerCard({ to, title, when, lines }: { to: string; title: string; when: string; lines: Array<string | null | undefined | false> }) {
  const [strong, ...rest] = lines.filter((line): line is string => Boolean(line));
  return (
    <li>
      <Link to={to} className="group flex items-center gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="min-w-0 flex-1">
          <p className="font-display font-semibold group-hover:text-primary">{title}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{when}</p>
          {strong && <p className="mt-1 text-sm font-medium">{strong}</p>}
          {rest.length > 0 && <p className="text-sm text-muted-foreground">{rest.join(" · ")}</p>}
        </div>
        <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}

function Answer({ answer }: { answer: AssistantAnswer }) {
  const { language } = answer;
  const words = ASSISTANT_WORDS[language];
  const when = (item: { startDate: string; endDate: string; city: string | null }) => [assistantDates(language, item.startDate, item.endDate), item.city].filter(Boolean).join(" · ");
  const searched = answer.about === "help" || answer.about === "other" ? "" : searchedFor(answer);
  let cards: ReactNode = null;
  let count = 0;
  if (answer.about === "expos") {
    count = answer.expos.length;
    cards = answer.expos.map((e) => <AnswerCard key={e.path} to={e.path} title={e.name} when={when(e)} lines={[ticketWords(language, e), e.venue]} />);
  } else if (answer.about === "stalls") {
    count = answer.stalls.length;
    cards = answer.stalls.map((s) => <AnswerCard key={s.path} to={s.path} title={s.name} when={when(s)} lines={[`${words.freeStalls(s.free)} · ${priceRange(s.priceFrom, s.priceTo)}`, s.sizes.join(", "), s.venue]} />);
  } else if (answer.about === "exhibitors") {
    count = answer.exhibitors.length;
    cards = answer.exhibitors.map((x) => <AnswerCard key={`${x.path}-${x.company}-${x.expo}`} to={x.path} title={x.company} when={`${x.expo} · ${when(x)}`} lines={[x.shows, x.stall && words.stall(x.stall)]} />);
  } else if (answer.about === "help") {
    const article = HELP_ARTICLES.find((a) => a.slug === answer.topic);
    const page = article ? { title: article.title, to: helpArticlePath(article.slug) } : OTHER_HELP[answer.topic] ?? { title: "Help center", to: "/help" };
    cards = <AnswerCard to={page.to} title={page.title} when={article?.description ?? ""} lines={[]} />;
  }
  return (
    <div lang={language} className="space-y-3">
      <p className="font-medium">{headline(answer)}</p>
      {cards && <ul className="space-y-3">{cards}</ul>}
      {"total" in answer && answer.total > count && count > 0 && (
        <p className="text-sm text-muted-foreground">
          {count} / {answer.total} · <Link lang="en" to={answer.about === "stalls" ? "/exhibitor-dashboard/discover" : "/events"} className="font-medium text-primary hover:underline">See all events</Link>
        </p>
      )}
      {searched && <p className="text-sm text-muted-foreground">{words.searched}: {searched}</p>}
    </div>
  );
}

/** Ask for an expo, a stall or an exhibitor in plain words. */
export default function Assistant() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { data: available, isLoading, isError, refetch } = useAssistantAvailable();
  const ask = useAskAssistant();
  const [question, setQuestion] = useState((params.get("q") ?? "").slice(0, MAX_LETTERS));
  const [turns, setTurns] = useState<Turn[]>(() => (kept && kept.userId === user?.id ? kept.turns : []));
  const lastTurn = useRef<HTMLLIElement>(null);
  const waiting = ask.isPending ? ask.variables.question : null;

  useEffect(() => {
    if (user) kept = { userId: user.id, turns };
  }, [user, turns]);

  const send = (text: string) => {
    const asked = text.trim();
    if (asked.length < 2 || ask.isPending) return;
    if (!user) {
      navigate(`/auth?redirect=${encodeURIComponent(`/assistant?q=${encodeURIComponent(asked)}`)}`);
      return;
    }
    ask.mutate(
      { question: asked, earlier: turns.slice(-EARLIER).map((t) => t.question) },
      {
        onSuccess: (answer) => {
          setTurns((all) => [...all, { id: Date.now(), question: asked, answer }]);
          setQuestion((now) => (now.trim() === asked ? "" : now));
          requestAnimationFrame(() => lastTurn.current?.scrollIntoView({ block: "start" }));
        },
      },
    );
  };

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SeoHead title="Ask ExhibitTix" description="Find expos, stalls and exhibitors by asking in English, Hindi or Gujarati." canonicalUrl="/assistant" robots="noindex,follow" />
      <Header />
      <main className="container mx-auto w-full max-w-2xl flex-1 px-4 py-8">
        <h1 className="font-display text-2xl font-bold md:text-3xl">Ask ExhibitTix</h1>
        <p className="mt-1 text-muted-foreground">Find an expo, a stall or an exhibitor. Ask in English, Hindi or Gujarati.</p>

        {isLoading ? (
          <Skeleton className="mt-6 h-40 rounded-xl" />
        ) : isError ? (
          <div className="mt-6"><ErrorState title="Couldn't open this page" description="Please try again." onRetry={() => refetch()} /></div>
        ) : !available && turns.length === 0 ? (
          <div className="mt-6"><EmptyState title="Asking is switched off right now" description="You can still search every event." action={<Button asChild><Link to="/events">Search events</Link></Button>} /></div>
        ) : (
          <>
            {turns.length > 0 && (
              <ol className="mt-6 space-y-8" aria-label="Questions and answers">
                {turns.map((turn, i) => (
                  <li key={turn.id} ref={i === turns.length - 1 ? lastTurn : undefined} className="scroll-mt-36 space-y-3">
                    <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary/10 px-4 py-2.5">{turn.question}</p>
                    <Answer answer={turn.answer} />
                  </li>
                ))}
              </ol>
            )}
            {waiting && turns.length > 0 && <p className="ml-auto mt-8 w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-primary/10 px-4 py-2.5">{waiting}</p>}
            <p role="status" className="sr-only">{waiting ? "Searching" : turns.length > 0 ? headline(turns[turns.length - 1].answer) : ""}</p>

            <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); send(question); }}>
              <Textarea
                aria-label="Your question"
                rows={2}
                maxLength={MAX_LETTERS}
                className="resize-none text-base"
                placeholder={turns.length > 0 ? "Ask something else" : "What are you looking for?"}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  // Enter sends, as in any chat. While a Hindi or Gujarati keyboard is still building a letter it must not.
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send(question);
                  }
                }}
              />
              <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={question.trim().length < 2 || ask.isPending}>
                {ask.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {ask.isPending ? "Searching" : "Ask"}
              </Button>
              {ask.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {ask.error.message} <Link to={`/events?q=${encodeURIComponent(ask.variables.question)}`} className="font-medium underline">Search events</Link>
                </p>
              )}
            </form>

            {turns.length === 0 && !waiting && (
              <div className="mt-8">
                <h2 className="text-sm font-medium text-muted-foreground">For example</h2>
                <ul className="mt-2 space-y-2">
                  {EXAMPLES.map((example) => (
                    <li key={example.lang}>
                      <Button type="button" variant="outline" lang={example.lang} className="h-auto min-h-11 w-full justify-start whitespace-normal text-left font-normal" onClick={() => { setQuestion(example.text); send(example.text); }}>{example.text}</Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="mt-8 text-sm text-muted-foreground">An AI service reads your question to search for you. We do not save it. Please leave out private details.</p>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
