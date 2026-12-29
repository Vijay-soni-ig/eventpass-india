import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DraftNote } from "@/lib/brochure";

/** What still needs the organizer after a brochure was read: each line goes to its field. */
export function DraftReview({ found, notes, onOpen, onAllRight }: { found: number; notes: DraftNote[]; onOpen: (note: DraftNote) => void; onAllRight: () => void }) {
  const check = notes.filter((n) => n.status === "check");
  const missing = notes.filter((n) => n.status === "missing");
  if (notes.length === 0) {
    return (
      <p role="status" className="flex items-center gap-2 rounded-xl border border-border bg-card p-4 text-sm">
        <CheckCircle2 className="h-5 w-5 shrink-0 text-success-ink" aria-hidden /> Everything from your brochure is checked.
      </p>
    );
  }
  const list = (title: string, items: DraftNote[]) =>
    items.length > 0 && (
      <div className="space-y-2">
        <p className="text-sm font-medium">{title}</p>
        <ul className="flex flex-wrap gap-2">
          {items.map((note) => (
            <li key={note.key} className="max-w-full">
              <Button variant="outline" size="sm" className="h-auto min-h-9 max-w-full whitespace-normal text-left" onClick={() => onOpen(note)}>{note.label}</Button>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <section aria-label="Check your brochure details" className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6">
      <div role="status">
        <h3 className="text-lg font-semibold">We filled in {found} {found === 1 ? "detail" : "details"}</h3>
        <p className="text-sm text-muted-foreground">Tap one to go to it. Nothing is saved until you create the exhibition.</p>
      </div>
      {list("Please check", check)}
      {list("Not in your brochure", missing)}
      {check.length > 1 && <Button variant="link" className="h-auto p-0" onClick={onAllRight}>I checked them, all are right</Button>}
    </section>
  );
}

/** The note under a field that came from the brochure. */
export function DraftNoteLine({ note, onRight }: { note: DraftNote | undefined; onRight: (key: string) => void }) {
  if (!note) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-warning-ink">
      <p className="min-w-0">
        {note.why}
        {note.from && <span className="text-muted-foreground"> Your brochure: “{note.from}”</span>}
      </p>
      {note.status === "check" && (
        <button type="button" className="min-h-8 font-medium text-primary underline-offset-2 hover:underline" onClick={() => onRight(note.key)}>Looks right</button>
      )}
    </div>
  );
}
