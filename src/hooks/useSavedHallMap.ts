import { useEffect, useMemo, useState } from "react";
import { mapAnswers, saveMap, useAnswersFrom, useReceivedAt } from "@/lib/offlineMap";
import { inApp } from "@/lib/nativeApp";
import { getPublicEventPath } from "@/lib/publicUrls";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";

/** Left alone for a moment, so saving never competes with loading the page. */
const SAVE_DELAY_MS = 3000;

/**
 * Keeps the hall map now open on this device, so it also opens without internet (see offlineMap.ts), and says whether
 * what is shown is live. `from` is null while it is; `saved` is true once the map is kept.
 */
export function useSavedHallMap(eventId: string, exhibitionId: string, floorPlans: PublicFloorPlan[]): { from: number | null; saved: boolean } {
  const paths = useMemo(() => [mapAnswers.event(eventId), mapAnswers.exhibition(exhibitionId), mapAnswers.floorPlans(exhibitionId)], [eventId, exhibitionId]);
  const extraData = useMemo(() => [mapAnswers.sessions(eventId)], [eventId]);
  const from = useAnswersFrom([...paths, ...extraData]);
  const scheduleAt = useReceivedAt(extraData);
  const receivedAt = useReceivedAt(paths);
  const pictures = floorPlans.flatMap((plan) => plan.backgroundUrl ?? []).join("\n");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    // The development server's files have no lasting names to save.
    if (inApp || !import.meta.env.PROD || receivedAt === null || !("serviceWorker" in navigator)) return;
    let stopped = false;
    let timer = 0;
    const save = async () => {
      const done = await saveMap({ page: getPublicEventPath(eventId), data: paths, extraData, pictures: pictures ? pictures.split("\n") : [] });
      const ready = done && (await navigator.serviceWorker.register("/service-worker.js").then(() => true, () => false));
      if (ready && !stopped) setSaved(true);
    };
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void save(), SAVE_DELAY_MS);
    };
    soon();
    // Parts that load later (the 3D hall, a dialog) are kept as well.
    const observer = typeof PerformanceObserver === "undefined" ? null : new PerformanceObserver((list) => {
      if (list.getEntries().some((entry) => new URL(entry.name, window.location.href).pathname.startsWith("/assets/") && !(entry as PerformanceResourceTiming).initiatorType.includes("fetch"))) soon();
    });
    observer?.observe({ entryTypes: ["resource"] });
    return () => {
      stopped = true;
      observer?.disconnect();
      window.clearTimeout(timer);
    };
  }, [eventId, paths, extraData, pictures, receivedAt, scheduleAt]);

  // The app keeps every map it shows (mobile/web/savedAnswers.ts), and its own files are on the phone anyway.
  return { from, saved: saved || (inApp && receivedAt !== null) };
}
