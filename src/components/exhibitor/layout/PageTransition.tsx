import { ReactNode, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

interface PageTransitionProps {
  children: ReactNode;
}

/**
 * Fades the dashboard page in when the route changes.
 *
 * Children render immediately (no hidden delay), and the subtree is not remounted, so
 * nested routes keep their state. The entrance uses the shared motion tokens and is
 * skipped entirely when the user prefers reduced motion.
 */
export function PageTransition({ children }: PageTransitionProps) {
  const { pathname } = useLocation();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof element.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const styles = getComputedStyle(document.documentElement);
    const duration = parseFloat(styles.getPropertyValue("--duration-slow")) || 300;
    const easing = styles.getPropertyValue("--ease-standard").trim() || "ease-out";
    const animation = element.animate(
      [
        { opacity: 0, transform: "translateY(4px)" },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { duration, easing },
    );
    return () => animation.cancel();
  }, [pathname]);

  return <div ref={ref}>{children}</div>;
}
