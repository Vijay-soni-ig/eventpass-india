import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

/** A row that swipes sideways on a phone and becomes a grid on wider screens (add the columns with `md:grid-cols-…`). */
export const SWIPE_ROW =
  "-mx-4 flex snap-x snap-proximity gap-3 overflow-x-auto scroll-pl-4 px-4 pb-2 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:mx-0 md:grid md:gap-4 md:overflow-visible md:px-0 md:pb-0";

interface HomeSectionProps {
  id: string;
  title: ReactNode;
  subtitle?: ReactNode;
  /** The one link on the right of the heading. */
  link?: { to: string; label: string; /** Read out after the label, when the label alone says too little. */ about?: string };
  actions?: ReactNode;
  /** Sits in a coloured panel instead of straight on the page. */
  panelClassName?: string;
  linkClassName?: string;
  children: ReactNode;
}

/** Every home section below the banner: one heading, at most one line under it, one link. */
export function HomeSection({ id, title, subtitle, link, actions, panelClassName, linkClassName, children }: HomeSectionProps) {
  return (
    <section className="container mx-auto px-4 pt-9 sm:pt-12" aria-labelledby={`${id}-heading`}>
      <div className={cn(panelClassName && "rounded-3xl p-5 sm:p-8", panelClassName)}>
        <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 sm:mb-5">
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-heading`} className="font-display text-xl font-semibold leading-tight sm:text-2xl">{title}</h2>
            {subtitle && <p className={cn("mt-1 text-sm", panelClassName ? "opacity-90" : "text-muted-foreground")}>{subtitle}</p>}
          </div>
          {actions && <div className="order-last -mx-4 w-[calc(100%+2rem)] overflow-x-auto px-4 [scrollbar-width:none] sm:order-none sm:mx-0 sm:w-auto sm:px-0 [&::-webkit-scrollbar]:hidden">{actions}</div>}
          {link && (
            <Link to={link.to} className={cn("inline-flex min-h-11 shrink-0 items-center text-sm font-medium text-primary underline-offset-4 hover:underline", linkClassName)}>
              {link.label}
              {link.about && <span className="sr-only"> {link.about}</span>}
            </Link>
          )}
        </div>
        {children}
      </div>
    </section>
  );
}
