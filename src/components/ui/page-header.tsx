import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  /** The page's H1. Keep it short and in sentence case. */
  title: ReactNode;
  /** One line that says what the page is for. */
  description?: ReactNode;
  /** Small label above the title, for context such as the workspace or parent record. */
  eyebrow?: ReactNode;
  /** Breadcrumb trail, rendered above the eyebrow and title. */
  breadcrumb?: ReactNode;
  /** Page-level actions. The primary action goes last so it sits on the right. */
  actions?: ReactNode;
  /** Leading element beside the title, such as a back button. */
  leading?: ReactNode;
  className?: string;
  titleClassName?: string;
}

/**
 * The one header for every dashboard and app screen (organizer, exhibitor, platform admin and
 * signed-in visitor pages): H1 + optional description on the left, actions on the right, stacking
 * on phones. Marketing pages use their own hero sections instead.
 */
export function PageHeader({
  title,
  description,
  eyebrow,
  breadcrumb,
  actions,
  leading,
  className,
  titleClassName,
}: PageHeaderProps) {
  return (
    <div className={cn("flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between", className)}>
      <div className="flex min-w-0 items-start gap-3">
        {leading}
        <div className="min-w-0 space-y-1">
          {breadcrumb}
          {eyebrow && <p className="text-xs font-medium uppercase tracking-wider text-primary">{eyebrow}</p>}
          <h1 className={cn("font-display text-page-title text-foreground break-words", titleClassName)}>{title}</h1>
          {/* A div, not a p: descriptions often carry badges and other block elements. */}
          {description && <div className="max-w-3xl text-sm text-muted-foreground">{description}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">{actions}</div>}
    </div>
  );
}
