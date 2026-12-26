import { useEffect, useMemo, useState } from "react";
import { createThemeReader, type ThemeReader } from "./themeColours";

export const prefersReducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A new reader whenever the page switches theme (the dark class on <html>), so the hall repaints. */
export function useThemeReader(): ThemeReader {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setVersion((v) => v + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    return () => observer.disconnect();
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reader = useMemo(() => createThemeReader(), [version]);
  useEffect(() => () => reader.dispose(), [reader]);
  return reader;
}
