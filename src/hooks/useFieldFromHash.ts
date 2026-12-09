import { useEffect } from "react";
import { useLocation } from "react-router-dom";

const FOCUSABLE = "input:not([type=hidden]):not([disabled]), textarea:not([disabled]), button:not([disabled]), [role=combobox]:not([disabled]), select:not([disabled])";

/**
 * Brings the field named by the URL hash (`#field-<key>`) into view and focuses it, so a
 * checklist link lands the organizer on the exact thing to fill in. Waits for `ready`
 * because form pages render their fields only after their data has loaded. A wrapper may
 * use `display: contents`, so the scroll target is its first focusable child.
 */
export function useFieldFromHash(ready: boolean) {
  const { hash } = useLocation();
  useEffect(() => {
    if (!ready || !hash.startsWith("#field-")) return;
    const frame = window.requestAnimationFrame(() => {
      const wrapper = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (!wrapper) return;
      const target = (wrapper.matches(FOCUSABLE) ? wrapper : wrapper.querySelector<HTMLElement>(FOCUSABLE)) ?? wrapper;
      target.scrollIntoView({ block: "center", behavior: "smooth" });
      target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hash, ready]);
}
