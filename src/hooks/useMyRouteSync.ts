import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/hooks/useAuth";
import { mergeRoutes, readRoute, readSynced, useMyRoute, writeRoute, writeSynced } from "@/lib/myRoute";

/** How long to wait after the last change before saving, so a run of taps is one request. */
const SAVE_DELAY_MS = 800;

/**
 * Keeps a signed-in visitor's "My route" for an exhibition with their account, so it is on their phone at the show.
 * On sign-in the route in this browser is joined with the saved one (stops removed offline stay removed); after that every change is saved. Signed out,
 * or if the server cannot be reached, the route simply stays in this browser.
 */
export function useMyRouteSync(exhibitionId: string | null | undefined) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const local = useMyRoute(exhibitionId);
  // What the account holds, as last seen; null until loaded.
  const saved = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Counts the times the internet came back: what failed meanwhile is tried again.
  const [reconnects, setReconnects] = useState(0);
  const [retryLoad, setRetryLoad] = useState(0);
  const loadFailed = useRef(false);

  useEffect(() => {
    const onOnline = () => {
      setReconnects((n) => n + 1);
      if (loadFailed.current) setRetryLoad((n) => n + 1);
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  useEffect(() => {
    saved.current = null;
    loadFailed.current = false;
    setLoaded(false);
    if (!userId || !exhibitionId) return;
    let cancelled = false;
    api
      .get<{ stallIds: string[] }>(`/api/exhibition-routes/${exhibitionId}`)
      .then(({ stallIds }) => {
        if (cancelled) return;
        saved.current = JSON.stringify(stallIds);
        writeRoute(exhibitionId, mergeRoutes(readRoute(exhibitionId), stallIds, readSynced(exhibitionId, userId)));
        // The account's own list, also when stops removed here are still to be saved below: if that fails, they are known as removed next time.
        writeSynced(exhibitionId, userId, stallIds);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) loadFailed.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [userId, exhibitionId, retryLoad]);

  useEffect(() => {
    if (!loaded || !userId || !exhibitionId) return;
    const sent = JSON.stringify(local);
    if (sent === saved.current) return;
    const timer = window.setTimeout(() => {
      api
        .put<{ stallIds: string[] }>(`/api/exhibition-routes/${exhibitionId}`, { stallIds: local })
        .then(({ stallIds }) => {
          saved.current = JSON.stringify(stallIds);
          writeSynced(exhibitionId, userId, stallIds);
          // The server drops stalls that no longer exist; take its answer unless the visitor changed the route meanwhile.
          if (JSON.stringify(readRoute(exhibitionId)) === sent) writeRoute(exhibitionId, stallIds);
        })
        .catch(() => undefined);
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [local, loaded, userId, exhibitionId, reconnects]);
}
