import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planToScene, type PlanInput } from "@/components/floorplan/three/planToScene";
import { computeHallInsights } from "./stallInsights";
import { analyseHall, type InsightsReply, type InsightsRequest } from "./hallAnalysis";

const stall = (id: string, x: number, y: number) => ({ id: `o-${id}`, stallId: id, x, y, width: 30, height: 30, rotation: 0, stall: { stallType: "standard", size: null } });
const plan = (): PlanInput => ({
  canvasWidth: 400,
  canvasHeight: 300,
  scaleMetresPerUnit: 0.1,
  objects: [stall("a", 60, 60), stall("b", 200, 60), stall("c", 60, 180)],
  elements: [{ id: "gate", type: "entrance", label: "Main gate", x: 170, y: 285, width: 60, height: 15, rotation: 0 }],
});

/** A stand-in for the browser's Worker that answers like insightsWorker.ts, or fails when told to. */
class FakeWorker {
  static created = 0;
  static crash = false;
  onmessage: ((e: MessageEvent<InsightsReply>) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeWorker.created++;
  }
  postMessage(request: InsightsRequest) {
    setTimeout(() => {
      if (FakeWorker.crash) this.onerror?.();
      else this.onmessage?.({ data: { id: request.id, ok: true, analysis: analyseHall(request) } } as MessageEvent<InsightsReply>);
    }, 0);
  }
  terminate() {}
}

// The client keeps one worker for the page, so each test loads a fresh copy of it.
const loadClient = async () => {
  vi.resetModules();
  return import("./hallInsightsClient");
};

describe("hall analysis in the background", () => {
  beforeEach(() => {
    FakeWorker.created = 0;
    FakeWorker.crash = false;
  });
  afterEach(() => vi.unstubAllGlobals());

  it("gives the same answer as working it out directly, from the plan or from a scene", async () => {
    const input = plan();
    const expected = computeHallInsights(planToScene(input));
    const { hallAnalysisFor } = await loadClient();
    const fromPlan = await hallAnalysisFor({}, { plan: input });
    const fromScene = await hallAnalysisFor({}, { scene: planToScene(input) });
    expect(fromPlan.insights.stalls).toEqual(expected.stalls);
    expect(fromScene.insights.stalls).toEqual(expected.stalls);
    expect(fromPlan.measured).toBe(true);
  });

  it("uses one worker and works each plan out once", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    const { hallAnalysisFor } = await loadClient();
    const key = {};
    const first = hallAnalysisFor(key, { plan: plan() });
    expect(hallAnalysisFor(key, { plan: plan() })).toBe(first);
    await first;
    await hallAnalysisFor({}, { plan: plan() });
    expect(FakeWorker.created).toBe(1);
  });

  it("works it out on the page when the worker fails", async () => {
    vi.stubGlobal("Worker", FakeWorker);
    FakeWorker.crash = true;
    const { hallAnalysisFor } = await loadClient();
    const analysis = await hallAnalysisFor({}, { plan: plan() });
    expect(analysis.insights.stalls).toHaveLength(3);
  });
});

describe("useHallAnalysis", () => {
  afterEach(() => vi.restoreAllMocks());

  it("reports a failure instead of loading forever", async () => {
    vi.resetModules();
    vi.doMock("./hallAnalysis", () => ({
      analyseHall: () => {
        throw new Error("broken plan");
      },
    }));
    const { createElement, act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { useHallAnalysis } = await import("./hallInsightsClient");
    const key = {};
    const seen: Array<{ analysis: unknown; failed: boolean }> = [];
    const Probe = () => {
      seen.push(useHallAnalysis(key, () => ({ plan: plan() })));
      return null;
    };
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(createElement(Probe)));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(seen[0]).toEqual({ analysis: null, failed: false });
    expect(seen[seen.length - 1]).toEqual({ analysis: null, failed: true });
    act(() => root.unmount());
    vi.doUnmock("./hallAnalysis");
  });
});
