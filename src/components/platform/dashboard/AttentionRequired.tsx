import { Link } from "react-router-dom";
import { AlertTriangle, AlertCircle, Info, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PlatformAttentionItem } from "@/hooks/platform/usePlatformAdmin";

const SEVERITY_CONFIG = {
  critical: { icon: AlertTriangle, className: "text-destructive bg-destructive/10" },
  warning: { icon: AlertCircle, className: "text-warning-ink bg-warning/10" },
  info: { icon: Info, className: "text-primary bg-primary/10" },
} as const;

function relativeTime(iso: string) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function AttentionRequired({ items }: { items: PlatformAttentionItem[] }) {
  return (
    <div className="bg-card border border-border rounded-xl p-5">
      <h2 className="mb-3 text-base font-semibold">Needs attention</h2>

      {items.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-success-ink" aria-hidden="true" />Nothing needs you right now.
        </p>
      ) : (
        <div className="space-y-2">
          {items.map((item) => {
            const config = SEVERITY_CONFIG[item.severity];
            const Icon = config.icon;
            return (
              <div key={item.id} className="flex flex-wrap items-start gap-3 rounded-lg border border-border p-3 sm:flex-nowrap">
                <div className={cn("w-8 h-8 rounded-md flex items-center justify-center flex-shrink-0", config.className)}>
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1 basis-3/4 sm:basis-0">
                  <p className="text-sm font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{item.context}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{relativeTime(item.timestamp)}</p>
                </div>
                <Button asChild variant="outline" size="sm" className="ml-11 h-11 flex-shrink-0 text-xs sm:ml-0 md:h-7">
                  <Link to={item.actionHref}>{item.actionLabel}</Link>
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
