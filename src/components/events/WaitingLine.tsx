import { useState } from "react";
import { Clock, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatCountdown, useCountdown } from "@/hooks/useCountdown";
import { saleOpensLabel } from "@/lib/eventStage";
import { aheadText, type SaleLineState } from "@/lib/saleLine";
import { cn } from "@/lib/utils";

type Waiting = Extract<SaleLineState, { state: "early" | "waiting" | "missed" }>;

/** Where somebody is in the waiting line, in place of what they are waiting for (`page`) or above it (`strip`). */
export function WaitingLine({ line, what, timezone, onJoinAgain, look = "page" }: {
  line: Waiting;
  /** "tickets" or "stall": what they choose when it is their turn. */
  what: "tickets" | "stall";
  timezone?: string | null;
  onJoinAgain: () => Promise<unknown>;
  look?: "page" | "strip";
}) {
  const [joining, setJoining] = useState(false);
  const opensIn = useCountdown(line.state === "waiting" ? line.opensAt : null);
  const Heading = look === "page" ? "h2" : "p";
  const opens = what === "tickets" ? "Tickets go on sale" : "Stall booking opens";
  const joinAgain = async () => {
    setJoining(true);
    try { await onJoinAgain(); } catch { toast.error("We couldn't join the line. Check your connection and try again."); } finally { setJoining(false); }
  };

  const words = line.state === "missed"
    ? { title: "Your turn is over", text: "Others were waiting, so the next person went in." }
    : line.state === "early"
      ? { title: `${opens} ${saleOpensLabel(line.opensAt, timezone)}`, text: `The line opens at ${saleOpensLabel(line.joinFrom, timezone)}. Everyone who is here before the start gets a random place, so there is no need to be the first.` }
      : line.opensAt
        ? { title: opensIn ? `Starts in ${formatCountdown(opensIn)}` : "Starting now", text: "You're in the line. Everyone who is here before the start gets a random place." }
        : { title: aheadText(line.ahead), text: `${line.minutes ? `About ${line.minutes} ${line.minutes === 1 ? "minute" : "minutes"} to go. ` : ""}You choose your ${what} when it's your turn.` };
  const Icon = line.state === "waiting" && !line.opensAt ? Users : Clock;

  return (
    <div className={cn(look === "page" ? "flex flex-col items-center py-8 text-center" : "flex items-start gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm")} data-testid="waiting-line">
      <Icon className={cn("shrink-0 text-primary", look === "page" ? "mb-4 h-12 w-12" : "mt-0.5 h-5 w-5")} aria-hidden="true" />
      <div className={cn(look === "page" ? "max-w-sm space-y-3" : "min-w-0 flex-1 space-y-1")}>
        {/* The clock would be read out every second, so only the line itself is announced. */}
        <Heading className={cn("font-semibold", look === "page" && "font-display text-2xl")} aria-live={opensIn === null ? "polite" : "off"}>{words.title}</Heading>
        <p className="text-muted-foreground">{words.text}</p>
        {line.state === "waiting" && <p className="text-sm text-muted-foreground">Keep this page open. If it closes, come back and you still have your place.</p>}
      </div>
      {line.state === "missed" && <Button className={look === "page" ? "mt-5" : "shrink-0"} size={look === "page" ? "lg" : "sm"} onClick={() => void joinAgain()} disabled={joining}>{joining ? "Joining..." : "Join the line again"}</Button>}
    </div>
  );
}

/** Tells them it is their turn and, near the end, how long they still have. */
export function YourTurn({ line, waited, what }: { line: SaleLineState | undefined; waited: boolean; what: "tickets" | "stall" }) {
  const left = useCountdown(line?.state === "in" ? line.until : null);
  if (left === null || (!waited && left > 3 * 60_000)) return null;
  return (
    <p className={cn("flex items-center gap-2 rounded-lg p-3 text-sm", left > 2 * 60_000 ? "bg-success/10" : "bg-warning/10")}>
      <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{waited && left > 3 * 60_000 && <span className="font-medium" role="status">It's your turn. </span>}<span role="timer">{formatCountdown(left)}</span> left to choose your {what}.</span>
    </p>
  );
}
