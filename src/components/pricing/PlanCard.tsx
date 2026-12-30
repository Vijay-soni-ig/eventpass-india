import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { planCadence, planLimits, planPrice, type LivePlan } from "@/lib/planCatalogue";
import { cn } from "@/lib/utils";

/**
 * One plan as the website shows it. The admin's preview uses the same card, so what they see before saving is what
 * visitors get. On a phone it is a short row: name, price and one line of limits.
 */
export function PlanCard({ plan, recommended = false, highlighted = recommended, badge = recommended ? "Recommended" : undefined, choice, action, compact = true }: {
  plan: LivePlan;
  recommended?: boolean;
  /** The blue border. */
  highlighted?: boolean;
  badge?: string;
  /** Something to pick inside the card, such as monthly or yearly. */
  choice?: ReactNode;
  action: ReactNode;
  /** False keeps the full card at every width. */
  compact?: boolean;
}) {
  const lines = [...planLimits(plan), ...plan.points];
  return (
    <div className={cn("flex h-full flex-col rounded-xl border bg-card p-4 md:p-5", highlighted ? "border-2 border-primary" : "border-border")}>
      <div className={cn(compact && "flex items-start justify-between gap-3 md:block")}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-lg font-semibold leading-tight">{plan.name}</h3>
            {badge && <Badge variant={highlighted ? "default" : "secondary"}>{badge}</Badge>}
          </div>
          {plan.tagline && <p className="mt-0.5 text-sm text-muted-foreground">{plan.tagline}</p>}
        </div>
        <p className={cn("shrink-0", compact ? "text-right md:mt-3 md:text-left" : "mt-3")}>
          <span className={cn("font-display font-bold tracking-tight", compact ? "text-xl md:text-3xl" : "text-3xl")}>{planPrice(plan)}</span>{" "}
          <span className={cn("text-sm text-muted-foreground", compact && "block md:inline")}>{planCadence(plan)}</span>
        </p>
      </div>
      {choice}
      {compact && <p className="mt-2 text-sm text-foreground md:hidden">{lines.join(" · ")}</p>}
      <ul className={cn("mt-4 flex-1 space-y-2 text-sm", compact && "hidden md:block")}>
        {lines.map((line) => (
          <li key={line} className="flex gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span>{line}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 md:mt-5">{action}</div>
    </div>
  );
}
