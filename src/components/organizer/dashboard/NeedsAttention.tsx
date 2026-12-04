import { Link } from "react-router-dom";
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useOrganizerAttention } from "@/hooks/organizer/useAnalytics";

const SEVERITY = {
  critical: { icon: AlertTriangle, className: "text-destructive bg-destructive/10", label: "Urgent" },
  warning: { icon: AlertCircle, className: "text-warning-ink bg-warning/10", label: "Action needed" },
  info: { icon: Info, className: "text-primary bg-primary/10", label: "Reminder" },
} as const;

/**
 * "Needs attention" list shown first on the organizer dashboard. A failed load
 * hides the section instead of blocking the rest of the dashboard.
 */
export function NeedsAttention() {
  const { data: items, isLoading, isError } = useOrganizerAttention();
  if (isError) return null;

  return (
    <section aria-labelledby="needs-attention-heading" className="bg-card border border-border rounded-xl p-4 sm:p-5">
      <h2 id="needs-attention-heading" className="text-sm font-semibold">Needs attention</h2>
      <p className="text-xs text-muted-foreground mt-0.5 mb-4">What to act on first across your events.</p>

      {isLoading ? (
        <div className="space-y-2" aria-hidden="true">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : !items || items.length === 0 ? (
        <div className="flex items-center gap-3 rounded-lg border border-border p-3">
          <CheckCircle2 className="w-5 h-5 shrink-0 text-success-ink" aria-hidden="true" />
          <p className="text-sm">You're all caught up. Nothing needs your attention right now.</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => {
            const config = SEVERITY[item.severity];
            const Icon = config.icon;
            return (
              <li key={item.id} className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-center">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className={cn("w-8 h-8 rounded-md flex items-center justify-center shrink-0", config.className)}>
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span className="sr-only">{config.label}</span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{item.title}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{item.context}</p>
                  </div>
                </div>
                <Button asChild variant="outline" size="sm" className="h-11 md:h-8 text-xs shrink-0 self-start sm:self-auto">
                  <Link to={item.actionHref}>{item.actionLabel}</Link>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
