import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageBandProps {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  /** A picture on the right (on top on a phone). Decorative: the title says what the page is. */
  photo?: { src: string; srcSet?: string } | null;
  children?: ReactNode;
  align?: "left" | "center";
  size?: "default" | "large";
}

/** The coloured band every public page opens with: blue to violet, rounded, the page's name, and a picture where one helps. */
export function PageBand({ title, description, eyebrow, photo, children, align = "left", size = "default" }: PageBandProps) {
  const centered = align === "center" && !photo;
  return (
    <section className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-tile-3 to-tile-4 text-on-brand">
      {photo && (
        <div aria-hidden="true" className="h-28 w-full overflow-hidden [clip-path:ellipse(95%_100%_at_50%_0)] sm:absolute sm:inset-y-0 sm:right-0 sm:h-full sm:w-[44%] sm:[clip-path:ellipse(88%_130%_at_92%_45%)]">
          <img src={photo.src} srcSet={photo.srcSet} sizes="(min-width: 640px) 44vw, 100vw" alt="" decoding="async" className="h-full w-full object-cover" />
        </div>
      )}
      <div className={cn("relative px-5 pb-6 sm:px-10", photo ? "pt-4 sm:max-w-[58%]" : "pt-7", size === "large" ? "sm:py-14" : "sm:py-10", centered && "text-center")}>
        {eyebrow && <p className="mb-2 text-sm font-medium text-on-brand/90">{eyebrow}</p>}
        <h1 className={cn("font-display text-3xl font-semibold leading-tight", size === "large" ? "md:text-5xl" : "md:text-4xl", centered ? "mx-auto max-w-4xl" : "max-w-3xl")}>{title}</h1>
        {description && <div className={cn("mt-2 max-w-2xl text-base text-on-brand/90", centered && "mx-auto")}>{description}</div>}
        {children && <div className="mt-5">{children}</div>}
      </div>
    </section>
  );
}
