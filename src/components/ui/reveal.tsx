import type { ElementType, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useInView } from "@/hooks/useInView";

interface RevealProps {
  children: ReactNode;
  /** Stagger step 0-5 (40ms each) for items revealed together. */
  step?: 0 | 1 | 2 | 3 | 4 | 5;
  as?: ElementType;
  className?: string;
}

const STEP_CLASS = ["", "stagger-1", "stagger-2", "stagger-3", "stagger-4", "stagger-5"] as const;

/** Fades content up 8px once as it scrolls into view. Uses the design-system
 *  motion tokens; reduced-motion visitors (and browsers without
 *  IntersectionObserver) see the content immediately with no animation. */
export function Reveal({ children, step = 0, as: Tag = "div", className }: RevealProps) {
  const { ref, inView } = useInView<HTMLElement>();
  return (
    <Tag
      ref={ref}
      className={cn(inView ? "animate-fade-up" : "opacity-0", inView && STEP_CLASS[step], className)}
    >
      {children}
    </Tag>
  );
}
