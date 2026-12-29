import { useSyncExternalStore } from "react";
import { api, isUnreachable } from "@/lib/apiClient";
import { answerSavedAt } from "@/lib/nativeApp";

/**
 * The last hall map a visitor opened, kept on their device so it also opens in a hall with weak or no internet.
 *
 * One browser cache holds everything it needs, for one event at a time: the page itself under its address, the app's
 * files, the plan's picture, and the public answers it is drawn from (under DATA). `public/service-worker.js`
 * reads the first three from the same cache; the answers are read here. Nothing private is kept: no sign-in, ticket
 * or account data goes through this file.
 */
export const MAP_CACHE = "hall-map-v1";
const DATA = "/offline-data";
const SAVED_AT = "x-saved-at";
/** With a saved copy to show, an answer slower than this is not waited for. */
const SLOW_MS = 4000;
/** Shorter once another answer was already too slow, so the waits do not add up. */
const STILL_SLOW_MS = 1000;

/** Answers received in this visit, to be saved when the map is opened. */
const received = new Map<string, { body: unknown; at: number }>();
/** Answers now shown from the saved copy, and when they were saved. */
const fromSaved = new Map<string, number>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function openCache(): Promise<Cache> {
  // Missing in old browsers and on pages without https; callers treat that as "nothing saved".
  return typeof caches === "undefined" ? Promise.reject(new Error("No cache")) : caches.open(MAP_CACHE);
}

async function readSaved(path: string): Promise<{ body: unknown; at: number } | null> {
  try {
    const response = await (await openCache()).match(DATA + path);
    return response ? { body: await response.json(), at: Number(response.headers.get(SAVED_AT)) || 0 } : null;
  } catch {
    return null;
  }
}

function dataResponse(answer: { body: unknown; at: number }): Response {
  return new Response(JSON.stringify(answer.body), { headers: { "Content-Type": "application/json", [SAVED_AT]: String(answer.at) } });
}

/** The public answers an event's hall map is drawn from. */
export const mapAnswers = {
  event: (eventId: string) => `/api/public/events/${eventId}`,
  exhibition: (exhibitionId: string) => `/api/public/exhibitions/${exhibitionId}`,
  /** The schedule, for the stages; an event may have none. */
  sessions: (eventId: string) => `/api/public/events/${eventId}/sessions`,
  floorPlans: (exhibitionId: string) => `/api/public/exhibitions/${exhibitionId}/floor-plans`,
};

/**
 * A public answer the hall map needs, from the server; from the copy saved on this device when the server cannot be
 * reached or is slow. An answer that comes in after that is given to `onLate`.
 */
export async function getOrSaved<T>(path: string, onLate: (body: T) => void): Promise<T> {
  let settled = false;
  const fresh = api.get<T>(path).then((body) => {
    // In the app an answer can come from the phone itself.
    const savedAt = answerSavedAt(path);
    if (savedAt === null) {
      received.set(path, { body, at: Date.now() });
      fromSaved.delete(path);
    } else fromSaved.set(path, savedAt);
    notify();
    if (settled) onLate(body);
    return body;
  });
  // Handled below; without this a failure after the saved copy was used would be reported as an error of the page.
  fresh.catch(() => undefined);
  const saved = await readSaved(path);
  if (!saved) return fresh;
  let timer = 0;
  try {
    return await Promise.race([fresh, new Promise<never>((_, reject) => (timer = window.setTimeout(() => reject(new Error("Slow")), fromSaved.size > 0 ? STILL_SLOW_MS : SLOW_MS)))]);
  } catch (error) {
    if (!isUnreachable(error)) throw error;
    settled = true;
    fromSaved.set(path, saved.at);
    notify();
    return saved.body as T;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Query settings for an answer that has a saved copy: try even when the browser says it is offline, and keep trying while the copy is shown. */
export function savedCopyOptions(path: string) {
  return { networkMode: "offlineFirst", refetchInterval: () => (fromSaved.has(path) ? 30_000 : false) } as const;
}

/** The app's own files this page has loaded so far: scripts, styles and fonts, with the 3D hall once it was opened. */
function loadedFiles(): string[] {
  const urls = [
    ...performance.getEntriesByType("resource").map((entry) => entry.name),
    ...Array.from(document.querySelectorAll<HTMLScriptElement>("script[src]"), (el) => el.src),
    ...Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"], link[rel="modulepreload"]'), (el) => el.href),
  ];
  const paths = urls.flatMap((url) => {
    const { origin, pathname } = new URL(url, window.location.href);
    return origin === window.location.origin && pathname.startsWith("/assets/") && !pathname.startsWith("/assets/ocr/") ? [pathname] : [];
  });
  return [...new Set(paths)];
}

export interface MapToSave {
  /** The event page's address, without a query. */
  page: string;
  /** The answers the map is drawn from. */
  data: string[];
  /** Answers that are saved only when there are any. */
  extraData?: string[];
  /** The plans' background pictures. */
  pictures: string[];
}

/** The page's own logo, light and dark. */
const LOGOS = ["/brand/logo-horizontal.svg", "/brand/logo-horizontal-reversed.svg"];

let saving: Promise<unknown> = Promise.resolve();

/**
 * Saves the map now open, in place of the one saved before. Resolves to true when all of it is on the device. One at
 * a time, so two events' maps never end up mixed.
 */
export function saveMap(map: MapToSave): Promise<boolean> {
  const run = () => save(map);
  // Also one at a time across tabs, where the browser can do that.
  const result = saving.then((): Promise<boolean> => (navigator.locks ? navigator.locks.request(MAP_CACHE, run) : run()));
  saving = result;
  return result;
}

async function save({ page, data: needed, extraData = [], pictures }: MapToSave): Promise<boolean> {
  try {
    const data = [...needed, ...extraData.filter((path) => received.has(path))];
    const answers = data.map((path) => ({ path, answer: received.get(path) }));
    if (answers.some(({ answer }) => !answer)) return false;
    const files = loadedFiles();
    const cache = await openCache();
    const shell = await fetch(page, { cache: "no-store", credentials: "omit" });
    const html = shell.ok ? await shell.clone().text() : "";
    // After a new release the page on the server belongs to other files than the ones loaded here: leave it for the next visit.
    const entry = files.find((file) => html.includes(`src="${file}"`));
    if (!entry) return false;
    // A new release: the old one's files are of no more use. The same one: keep the 3D hall even when not opened this time.
    const sameRelease = !!(await cache.match(entry));
    const pictureUrls = [...LOGOS, ...pictures].map((url) => new URL(url, window.location.href).href);
    const keep = new Set([page, "/analytics.js", ...files, ...[...needed, ...extraData].map((path) => DATA + path)].map((path) => new URL(path, window.location.origin).href).concat(pictureUrls));
    const keepFile = async (file: string) => {
      if (await cache.match(file)) return;
      const response = await fetch(file);
      if (!response.ok || response.headers.get("Content-Type")?.includes("text/html")) throw new Error(`Could not save ${file}`);
      await cache.put(file, response);
    };
    await Promise.all(files.map(keepFile));
    await Promise.all(answers.map(({ path, answer }) => answer && cache.put(DATA + path, dataResponse(answer))));
    // The page last: with it in place, the map opens without internet.
    await cache.put(page, shell);
    // Only now is the map saved before let go: a save cut short leaves that one whole.
    for (const request of await cache.keys()) {
      const isFile = new URL(request.url).pathname.startsWith("/assets/");
      if (!keep.has(request.url) && !(isFile && sameRelease)) await cache.delete(request);
    }
    // The map is complete without these: a blocker may stop the first, and a picture may be gone.
    await Promise.allSettled([
      keepFile("/analytics.js"),
      ...pictureUrls.map(async (url) => {
        if (await cache.match(url)) return;
        const response = await fetch(url, { mode: "no-cors", credentials: "omit" });
        if (response.ok || response.type === "opaque") await cache.put(url, response);
      }),
    ]);
    return true;
  } catch {
    // Offline, no space, or storage blocked: the map simply is not kept.
    return false;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

/**
 * When the answers shown are not live, the time they are from (ms): the oldest saved copy in use, or, once the device
 * goes offline, the last answer received. Null while live.
 */
export function useAnswersFrom(paths: string[]): number | null {
  return useSyncExternalStore(subscribe, () => answersFrom(paths), () => null);
}

/** Whether the browser thinks there is internet. True does not mean that the server can be reached. */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

/** When the answers were last received from the server in this visit (ms); null until all of them were. */
export function useReceivedAt(paths: string[]): number | null {
  return useSyncExternalStore(
    subscribe,
    () => {
      const times = paths.map((path) => received.get(path)?.at ?? 0);
      return times.every((at) => at > 0) ? Math.max(...times) : null;
    },
    () => null
  );
}

export function answersFrom(paths: string[], online = navigator.onLine): number | null {
  const saved = paths.flatMap((path) => fromSaved.get(path) ?? []);
  if (saved.length) return Math.min(...saved);
  if (online) return null;
  const times = paths.flatMap((path) => received.get(path)?.at ?? []);
  return times.length ? Math.min(...times) : null;
}
