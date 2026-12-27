import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PAGE = "/event/7071c3ac-3630-4f9f-a33a-1e55750331ca";
const DATA = ["/api/public/events/e1", "/api/public/exhibitions/x1", "/api/public/exhibitions/x1/floor-plans"];
const PICTURE = "https://files.example.com/plan.png";

/** Enough of the browser's Cache for these tests. */
class FakeCache {
  store = new Map<string, Response>();
  key = (request: string | { url: string }) => new URL(typeof request === "string" ? request : request.url, window.location.origin).href;
  match = async (request: string) => this.store.get(this.key(request))?.clone();
  put = async (request: string, response: Response) => void this.store.set(this.key(request), response);
  delete = async (request: { url: string }) => this.store.delete(this.key(request));
  keys = async () => [...this.store.keys()].map((url) => ({ url }));
  paths = () => [...this.store.keys()].map((url) => url.replace(window.location.origin, "")).sort();
}

let cache: FakeCache;
let release: string;
let online: boolean;
let answers: Record<string, unknown>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  vi.resetModules();
  cache = new FakeCache();
  release = "a1";
  online = true;
  answers = Object.fromEntries(DATA.map((path) => [path, { path, version: 1 }]));
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("caches", { open: async () => cache });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (!online) throw new TypeError("Failed to fetch");
    if (url === PAGE) return new Response(`<script type="module" src="/assets/index-${release}.js"></script>`);
    if (url in answers) return json(answers[url]);
    if (url.startsWith("/api/")) return json({ error: "Not found" }, 404);
    return new Response("file", { headers: { "Content-Type": "text/javascript" } });
  }));
  document.head.innerHTML = '<script type="module" src="/assets/index-a1.js"></script><link rel="modulepreload" href="/assets/EventDetail-a1.js"><script src="/assets/ocr/worker.js"></script>';
});
afterEach(() => vi.unstubAllGlobals());

async function openAndSave() {
  const map = await import("./offlineMap");
  for (const path of DATA) await map.getOrSaved(path, () => undefined);
  const saved = await map.saveMap({ page: PAGE, data: DATA, pictures: [PICTURE] });
  return { map, saved };
}

const LOGOS = ["/brand/logo-horizontal-reversed.svg", "/brand/logo-horizontal.svg"];

describe("the saved hall map", () => {
  it("keeps the page, its files, its answers and the plan's picture", async () => {
    const { saved } = await openAndSave();
    expect(saved).toBe(true);
    expect(cache.paths()).toEqual([
      "/analytics.js", "/assets/EventDetail-a1.js", "/assets/index-a1.js", ...LOGOS, PAGE, PICTURE, ...DATA.map((path) => `/offline-data${path}`),
    ].sort());
  });

  it("answers from the saved copy without internet, and says how old it is", async () => {
    await openAndSave();
    vi.resetModules();
    online = false;
    const map = await import("./offlineMap");
    expect(await map.getOrSaved(DATA[2], () => undefined)).toEqual({ path: DATA[2], version: 1 });
    expect(map.answersFrom(DATA, true)).toBeGreaterThan(0);
    online = true;
    await map.getOrSaved(DATA[2], () => undefined);
    expect(map.answersFrom(DATA, true)).toBeNull();
  });

  it("does not hide a real answer such as 'not found' behind the saved copy", async () => {
    const { map } = await openAndSave();
    delete answers[DATA[0]];
    await expect(map.getOrSaved(DATA[0], () => undefined)).rejects.toMatchObject({ status: 404 });
  });

  it("fails as before when nothing was saved", async () => {
    online = false;
    const map = await import("./offlineMap");
    await expect(map.getOrSaved(DATA[0], () => undefined)).rejects.toBeInstanceOf(TypeError);
  });

  it("does not wait long on a weak connection, and passes the late answer on", async () => {
    const { map } = await openAndSave();
    vi.useFakeTimers();
    try {
      let answer: (response: Response) => void = () => undefined;
      vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
      const late = vi.fn();
      const shown = map.getOrSaved(DATA[0], late);
      await vi.advanceTimersByTimeAsync(4000);
      expect(await shown).toEqual({ path: DATA[0], version: 1 });
      answer(json({ version: 2 }));
      await vi.advanceTimersByTimeAsync(1);
      expect(late).toHaveBeenCalledWith({ version: 2 });
      expect(map.answersFrom(DATA, true)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("replaces the event saved before", async () => {
    const { map } = await openAndSave();
    const other = "/api/public/events/e2";
    answers[other] = {};
    await map.getOrSaved(other, () => undefined);
    expect(await map.saveMap({ page: "/event/other", data: [other], pictures: [] })).toBe(false);
    release = "a1";
    vi.mocked(fetch).mockImplementationOnce(async () => new Response('<script src="/assets/index-a1.js"></script>'));
    expect(await map.saveMap({ page: "/event/other", data: [other], pictures: [] })).toBe(true);
    expect(cache.paths()).toEqual(["/analytics.js", "/assets/EventDetail-a1.js", "/assets/index-a1.js", ...LOGOS, "/event/other", `/offline-data${other}`]);
  });

  it("keeps the earlier map whole when a save is cut short, and does without what a blocker stops", async () => {
    const { map } = await openAndSave();
    const before = cache.paths();
    const answer = vi.mocked(fetch).getMockImplementation()!;
    const failing = (part: string) => vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes(part)) throw new TypeError("Failed to fetch");
      return answer(url, init);
    });
    document.head.innerHTML += '<link rel="modulepreload" href="/assets/Dialog-a1.js">';
    failing("Dialog");
    expect(await map.saveMap({ page: PAGE, data: [DATA[0]], pictures: [] })).toBe(false);
    expect(cache.paths()).toEqual(before);
    cache.store.clear();
    failing("analytics");
    expect(await map.saveMap({ page: PAGE, data: DATA, pictures: [] })).toBe(true);
  });

  it("leaves the saved map alone while the page on the server is of a newer release than this one", async () => {
    const { map } = await openAndSave();
    const before = cache.paths();
    release = "b2";
    expect(await map.saveMap({ page: PAGE, data: DATA, pictures: [] })).toBe(false);
    expect(cache.paths()).toEqual(before);
  });

  it("drops the old release's files once the new one is open", async () => {
    await openAndSave();
    vi.resetModules();
    release = "b2";
    document.head.innerHTML = '<script type="module" src="/assets/index-b2.js"></script>';
    await openAndSave();
    expect(cache.paths().filter((path) => path.startsWith("/assets/"))).toEqual(["/assets/index-b2.js"]);
  });
});
