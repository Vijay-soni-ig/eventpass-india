import { Link } from "react-router-dom";
import { CheckCircle2, Circle, ChevronRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { summarizeChecklist, type ChecklistItem } from "@/lib/publishChecklist";

interface PublishChecklistProps {
  items: ChecklistItem[];
  /** "card" sits on an overview page; "list" sits inside the publish dialog. */
  variant?: "card" | "list";
  /** Draft or unpublished wording for the card heading, e.g. "event" or "exhibition". */
  noun?: string;
  /** Can the viewer edit? Without edit rights missing items are shown but not linked. */
  canEdit?: boolean;
  /** Called when a link is followed, so a dialog can close itself. */
  onNavigate?: () => void;
}

function ChecklistRows({ items, canEdit, onNavigate }: { items: ChecklistItem[]; canEdit: boolean; onNavigate?: () => void }) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border" aria-label="Publish checklist">
      {items.map((item) => {
        const body = (
          <>
            {item.done
              ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success-ink" aria-hidden="true" />
              : <Circle className={`h-4 w-4 shrink-0 ${item.required ? "text-warning-ink" : "text-muted-foreground"}`} aria-hidden="true" />}
            <span className="min-w-0 flex-1">
              <span className={item.done ? "text-muted-foreground" : "font-medium"}>{item.label}</span>
              {item.required && !item.done && <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 text-xs font-medium text-warning-ink">Required</span>}
              <span className="sr-only">{item.done ? ", done" : item.required ? ", missing" : ", recommended"}</span>
              {!item.done && <span className="block text-xs text-muted-foreground">{item.hint}</span>}
            </span>
          </>
        );
        return (
          <li key={item.key}>
            {!item.done && canEdit ? (
              <Link
                to={item.to}
                onClick={onNavigate}
                className="flex items-center gap-3 px-3 py-2.5 text-sm transition-colors hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
              >
                {body}
                <span className="shrink-0 text-xs font-medium text-primary">Add</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            ) : (
              <div className="flex items-center gap-3 px-3 py-2.5 text-sm">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The organizer's "before you publish" list: what the server requires, then what makes the
 * public page convincing. Each missing item links straight to its field.
 */
export function PublishChecklist({ items, variant = "card", noun = "event", canEdit = true, onNavigate }: PublishChecklistProps) {
  const summary = summarizeChecklist(items);
  const percent = Math.round((summary.done / summary.total) * 100);
  const blocked = summary.missingRequired.length > 0;
  const status = blocked
    ? `Add the ${summary.missingRequired.length === 1 ? "required item" : `${summary.missingRequired.length} required items`} to publish.`
    : summary.missingRecommended.length > 0
      ? "Ready to publish. The rest is optional but helps people decide to come."
      : "Everything is in place. Publish when you're ready.";

  if (variant === "list") {
    return (
      <div className="space-y-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium">{summary.done} of {summary.total} ready</span>
            <span className="text-muted-foreground">{percent}%</span>
          </div>
          <Progress value={percent} aria-label={`${summary.done} of ${summary.total} checklist items ready`} />
        </div>
        <ChecklistRows items={items} canEdit={canEdit} onNavigate={onNavigate} />
      </div>
    );
  }

  return (
    <Card role="region" aria-labelledby="publish-checklist-title">
      <CardContent className="space-y-4 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="publish-checklist-title" className="text-base font-semibold">Get your {noun} ready to publish</h2>
            <p className="mt-1 text-sm text-muted-foreground">This {noun} is a draft, so only your team can see it. {status}</p>
          </div>
          <span className="shrink-0 text-sm font-medium">{summary.done} of {summary.total} ready</span>
        </div>
        <Progress value={percent} aria-label={`${summary.done} of ${summary.total} checklist items ready`} />
        <ChecklistRows items={items} canEdit={canEdit} onNavigate={onNavigate} />
      </CardContent>
    </Card>
  );
}
