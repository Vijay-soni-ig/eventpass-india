import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAP_CACHE } from "./offlineMap";

const source = readFileSync("public/service-worker.js", "utf8");
const ORIGIN = "https://app.example.com";
const PAGE = "/event/7071c3ac-3630-4f9f-a33a-1e55750331ca";

type Fetch = { mode?: string; destination?: string; method?: string };
let saved: Record<string, string>;
let network: ReturnType<typeof vi.fn>;
let onFetch: (event: unknown) => void;

/** What the script answers a request with; undefined when it leaves the request to the browser. */
function ask(url: string, { mode = "cors", destination = "", method = "GET" }: Fetch = {}): Promise<Response> | undefined {
  let answer: Promise<Response> | undefined;
  onFetch({ request: { url: new URL(url, ORIGIN).href, mode, destination, method }, respondWith: (response: Promise<Response>) => (answer = response) });
  return answer;
}
const text = async (answer: Promise<Response> | undefined) => (await answer!).text();

beforeEach(() => {
  saved = { [PAGE]: "saved page", "/assets/index-a1.js": "saved file", "https://files.example.com/plan.png": "saved picture" };
  network = vi.fn(async () => new Response("live"));
  const handlers: Record<string, (event: unknown) => void> = {};
  const self = { location: { origin: ORIGIN }, addEventListener: (name: string, handler: (event: unknown) => void) => (handlers[name] = handler) };
  const caches = {
    match: async (key: string, { cacheName }: { cacheName: string }) => (cacheName === MAP_CACHE && key in saved ? new Response(saved[key]) : undefined),
  };
  new Function("self", "caches", "fetch", source)(self, caches, network);
  onFetch = handlers.fetch;
});

describe("the background script", () => {
  it("opens the saved event page without internet, also from a sign's link", async () => {
    network.mockRejectedValue(new TypeError("offline"));
    expect(await text(ask(PAGE, { mode: "navigate" }))).toBe("saved page");
    expect(await text(ask(`${PAGE}?here=abc&utm_source=hall-sign`, { mode: "navigate" }))).toBe("saved page");
  });

  it("prefers the live page, and uses the saved one when the server is down", async () => {
    expect(await text(ask(PAGE, { mode: "navigate" }))).toBe("live");
    network.mockResolvedValue(new Response("down", { status: 502 }));
    expect(await text(ask(PAGE, { mode: "navigate" }))).toBe("saved page");
  });

  it("does not wait long for a slow page", async () => {
    vi.useFakeTimers();
    try {
      network.mockReturnValue(new Promise(() => undefined));
      const answer = ask(PAGE, { mode: "navigate" });
      await vi.advanceTimersByTimeAsync(4000);
      expect(await text(answer)).toBe("saved page");
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails as usual for an event that was not saved", async () => {
    network.mockRejectedValue(new TypeError("offline"));
    await expect(ask("/event/8071c3ac-3630-4f9f-a33a-1e55750331ca", { mode: "navigate" })).rejects.toBeInstanceOf(TypeError);
  });

  it("hands out saved files and the plan's picture", async () => {
    expect(await text(ask("/assets/index-a1.js"))).toBe("saved file");
    expect(network).not.toHaveBeenCalled();
    expect(await text(ask("/assets/other-a1.js"))).toBe("live");
    network.mockRejectedValue(new TypeError("offline"));
    expect(await text(ask("https://files.example.com/plan.png", { mode: "no-cors", destination: "image" }))).toBe("saved picture");
  });

  it("stays out of everything else: data, other pages and anything that is not a read", () => {
    expect(ask("/api/auth/me")).toBeUndefined();
    expect(ask("/api/public/events/e1")).toBeUndefined();
    expect(ask("/my-tickets", { mode: "navigate" })).toBeUndefined();
    expect(ask(`${PAGE}/tickets`, { mode: "navigate" })).toBeUndefined();
    expect(ask(PAGE, { method: "POST" })).toBeUndefined();
  });
});
