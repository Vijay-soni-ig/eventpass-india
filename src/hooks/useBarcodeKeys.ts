import { useEffect } from "react";

/** A hand scanner types what it reads, very fast, and ends with Enter. Slow typing by a person is not a scan. */
export function useBarcodeKeys(onScan: (code: string) => void) {
  useEffect(() => {
    let typed = "";
    let lastKey = 0;
    const listen = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.timeStamp - lastKey > 200) typed = "";
      lastKey = event.timeStamp;
      if (event.key === "Enter") {
        if (typed.length >= 10) { event.preventDefault(); onScan(typed); }
        typed = "";
      } else if (event.key.length === 1) typed += event.key;
    };
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, [onScan]);
}
