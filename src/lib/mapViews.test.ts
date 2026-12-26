import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("trackMapView", () => {
  const sendBeacon = vi.fn((_url: string) => true);
  beforeEach(() => {
    vi.resetModules();
    sessionStorage.clear();
    sendBeacon.mockClear();
    Object.defineProperty(navigator, "sendBeacon", { value: sendBeacon, configurable: true });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, "sendBeacon");
  });

  it("counts each map and each kind once per visit, also after a reload", async () => {
    let { trackMapView } = await import("./mapViews");
    trackMapView("plan-a", "map");
    trackMapView("plan-a", "map");
    trackMapView("plan-a", "3d");
    trackMapView("plan-b", "map");
    vi.resetModules();
    ({ trackMapView } = await import("./mapViews"));
    trackMapView("plan-a", "3d");
    expect(sendBeacon.mock.calls.map(([url]) => url.replace(/^.*\/api/, "/api"))).toEqual([
      "/api/public/floor-plans/plan-a/views/map",
      "/api/public/floor-plans/plan-a/views/3d",
      "/api/public/floor-plans/plan-b/views/map",
    ]);
  });
});
