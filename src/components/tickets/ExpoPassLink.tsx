import { Link } from "react-router-dom";
import { ChevronRight, Stamp } from "lucide-react";
import { useMyExpoPass } from "@/hooks/useExpoPass";

/** On the ticket: the way to the visitor's Expo Pass. Nothing when the event has none. */
export function ExpoPassLink({ eventId }: { eventId: string }) {
  const { data: pass } = useMyExpoPass(eventId);
  if (!pass) return null;
  const { total, needed, unlocked } = pass.progress;
  return (
    <Link to={`/expo-pass/${eventId}`} className="flex min-h-16 items-center gap-3 rounded-xl border border-border bg-card p-4 hover:bg-muted/50 print:hidden">
      <Stamp className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">Expo Pass: {Math.min(total, needed)} of {needed} stamps</span>
        <span className="block text-sm text-muted-foreground">{unlocked ? "Offers unlocked" : "Visit stalls and unlock offers"}</span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Link>
  );
}
