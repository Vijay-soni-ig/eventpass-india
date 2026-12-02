import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface MarketingHeroProps {
  /** Short uppercase label above the title. */
  eyebrow?: ReactNode;
  /** The page H1, in sentence case. */
  title: ReactNode;
  description?: ReactNode;
  /** Actions, search fields or meta shown under the description. */
  children?: ReactNode;
  align?: "center" | "left";
  size?: "default" | "large";
  className?: string;
}

/**
 * The one hero for public marketing, help and policy pages: brand navy ground, white Poppins
 * SemiBold title, optional eyebrow, description and actions. Keeps every public page on the
 * same spacing, type scale and colour treatment.
 */
export function MarketingHero({
  eyebrow,
  title,
  description,
  children,
  align = "center",
  size = "default",
  className,
}: MarketingHeroProps) {
  const centered = align === "center";
  return (
    <section
      className={cn(
        "gradient-hero text-primary-foreground",
        size === "large" ? "py-16 md:py-24" : "py-12 md:py-16",
        className,
      )}
    >
      <div className={cn("container mx-auto", centered && "text-center")}>
        {eyebrow && (
          <p className="mb-3 text-xs font-medium uppercase tracking-wider text-accent">{eyebrow}</p>
        )}
        <h1
          className={cn(
            "font-display font-semibold text-primary-foreground",
            size === "large" ? "text-h2 md:text-h1 lg:text-display" : "text-h2 md:text-h1",
            centered ? "mx-auto max-w-4xl" : "max-w-3xl",
          )}
        >
          {title}
        </h1>
        {description && (
          <p
            className={cn(
              "mt-4 max-w-2xl text-base text-primary-foreground/85 md:text-lg",
              centered && "mx-auto",
            )}
          >
            {description}
          </p>
        )}
        {children && <div className="mt-8">{children}</div>}
      </div>
    </section>
  );
}
