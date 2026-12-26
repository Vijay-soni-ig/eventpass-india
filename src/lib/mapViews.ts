import { useEffect, useState, type RefObject } from "react";

const API_URL = import.meta.env.VITE_API_URL || "";

/** "map": the hall map was looked at, flat or in 3D. "3d": it was looked at in 3D. */
export type MapViewKind = "map" | "3d";

const counted = new Set<string>();

/** Counts a look at a hall map, once per visit (browser tab). Only a total is kept; nothing about the person is sent. */
export function trackMapView(floorPlanId: string, kind: MapViewKind) {
  const key = `map-view:${floorPlanId}:${kind}`;
  if (counted.has(key)) return;
  counted.add(key);
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch {
    // Storage may be off; the set above still counts once per page load.
  }
  const url = `${API_URL}/api/public/floor-plans/${encodeURIComponent(floorPlanId)}/views/${kind}`;
  try {
    if (typeof navigator.sendBeacon === "function" && navigator.sendBeacon(url)) return;
    void fetch(url, { method: "POST", keepalive: true }).catch(() => undefined);
  } catch {
    // Counting is best effort; never get in the visitor's way.
  }
}

/** Counts looks at the map in `ref` once it is on the screen. Without a floor plan id nothing is counted. */
export function useMapViewCount(ref: RefObject<HTMLElement>, floorPlanId: string | undefined, in3d: boolean) {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!floorPlanId || seen || !el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "-80px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, floorPlanId, seen]);
  useEffect(() => {
    if (!floorPlanId || !seen) return;
    trackMapView(floorPlanId, "map");
    if (in3d) trackMapView(floorPlanId, "3d");
  }, [floorPlanId, seen, in3d]);
}
