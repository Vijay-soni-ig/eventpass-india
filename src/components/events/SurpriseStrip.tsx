import { useState } from "react";
import { Dices } from "lucide-react";
import { eventCountLabel } from "@/lib/eventLabels";

/** For someone who cannot choose: one button that opens a random event from the list they are looking at. */
export function SurpriseStrip({ total, onPick }: { total: number; onPick: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <section aria-labelledby="surprise-heading" className="mt-9 flex flex-col gap-4 rounded-3xl bg-sun p-5 text-sun-foreground sm:flex-row sm:items-center sm:justify-between sm:px-8 sm:py-6">
      <div>
        <h2 id="surprise-heading" className="font-display text-xl font-semibold sm:text-2xl">Can't decide?</h2>
        <p className="mt-1">Let us pick one of these {eventCountLabel(total, null)} for you.</p>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={() => { setBusy(true); void onPick().finally(() => setBusy(false)); }}
        className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand-navy px-6 font-semibold text-on-brand transition-transform duration-fast ease-standard focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-navy disabled:opacity-70 motion-safe:hover:scale-105"
      >
        <Dices className="h-5 w-5" aria-hidden="true" />
        Surprise me
      </button>
    </section>
  );
}
