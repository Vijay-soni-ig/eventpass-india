import { useEffect, useRef, useState } from "react";

/** True once the element has entered the viewport (one-shot). Renders as
 *  visible immediately when IntersectionObserver is missing or the visitor
 *  prefers reduced motion, so content is never hidden by an animation. */
export function useInView<T extends Element>(rootMargin = "0px 0px -10% 0px") {
  const ref = useRef<T | null>(null);
  const canObserve = typeof window !== "undefined" && "IntersectionObserver" in window;
  const reduced = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [inView, setInView] = useState(!canObserve || reduced);

  useEffect(() => {
    if (inView || !ref.current) return;
    const el = ref.current;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setInView(true);
        observer.disconnect();
      }
    }, { rootMargin });
    observer.observe(el);
    return () => observer.disconnect();
  }, [inView, rootMargin]);

  return { ref, inView };
}
