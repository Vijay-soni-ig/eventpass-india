// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";

const analysis = vi.hoisted(() => ({ of: null as null | ((plan: { id: string; objects: unknown[] }) => Promise<unknown>) }));
vi.mock("@/components/floorplan/walk/hallInsightsClient", () => ({ hallAnalysisFor: (plan: { id: string; objects: unknown[] }) => analysis.of!(plan) }));

import { STALL_FEATURE_LABELS } from "@/lib/stallFeatures";
import { StallFinder } from "./StallFinder";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });

const stall = (code: string, over: Partial<PublicStallSummary> = {}): PublicStallSummary => ({ id: code, code, stallType: "standard", size: "3m x 3m", price: 5000, status: "available", ...over });
const plan = (id: string, ...stalls: PublicStallSummary[]) =>
  ({ id, name: `Hall ${id}`, canvasWidth: 800, canvasHeight: 600, elements: [], objects: stalls.map((s) => ({ id: `o-${s.id}`, stallId: s.id, stall: s })) }) as unknown as PublicFloorPlan;
const insight = (percentile: number) => ({ percentile, toEntrance: 100 - percentile, toFood: null, toStage: null, toRestroom: null });

let root: Root;
let box: HTMLElement;
const onShow = vi.fn();
const show = async (floorPlans: PublicFloorPlan[]) => {
  await act(async () => root.render(createElement(StallFinder, { floorPlans, onShow })));
};
const button = (name: string) => Array.from(box.querySelectorAll("button")).find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const press = async (name: string) => {
  const found = button(name);
  if (!found) throw new Error(`No button ${name}`);
  await act(async () => found.click());
};
const picks = () => Array.from(box.querySelectorAll("ol li p.font-semibold")).map((p) => p.lastElementChild?.textContent);
const type = async (value: string) => {
  const input = box.querySelector<HTMLInputElement>("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

beforeEach(() => {
  onShow.mockReset();
  analysis.of = async (p) => ({ measured: true, insights: { assumedEntrance: false, stalls: p.objects.map((_, i) => insight((i + 1) * 20)) } });
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe("StallFinder", () => {
  it("suggests the best three of all halls and shows one on the map", async () => {
    await show([plan("A", stall("A-1"), stall("A-2"), stall("A-3", { status: "sold" })), plan("B", stall("B-1"), stall("B-2"), stall("B-3"), stall("B-4"))]);
    await press("Find my best stall");
    expect(document.activeElement?.textContent).toBe("Find my best stall");
    expect(picks()).toEqual(["Stall B-4", "Stall B-3", "Stall A-2"]);
    expect(box.textContent).toContain("Hall B");
    await press("Show Stall B-4 on the map");
    expect(onShow).toHaveBeenCalledWith("B-4", true);
  });

  it("keeps to the budget, and names the lowest price when nothing fits it", async () => {
    await show([plan("A", stall("A-1", { price: 4000 }), stall("A-2", { price: 9000 }))]);
    await press("Find my best stall");
    await type("5000");
    expect(picks()).toEqual(["Stall A-1"]);
    await type("1000");
    expect(picks()).toEqual([]);
    expect(box.querySelector('[role="status"]')?.textContent).toMatch(/lowest price for what you need is ₹4,000/);
  });

  it("allows three priorities at a time", async () => {
    await show([plan("A", stall("A-1", { price: 4000, stallType: "corner" }), stall("A-2"))]);
    await press("Find my best stall");
    await press("Low price");
    await press("Open on two sides");
    expect(button("Near the entrance")?.disabled).toBe(true);
    await press("Low price");
    expect(button("Near the entrance")?.disabled).toBe(false);
  });

  it("still works on price and size when a hall cannot be worked out", async () => {
    analysis.of = () => Promise.reject(new Error("no"));
    await show([plan("A", stall("A-1", { price: 9000 }), stall("A-2", { price: 4000 }))]);
    await press("Find my best stall");
    expect(button("Many passing visitors")).toBeUndefined();
    expect(picks()).toEqual(["Stall A-2", "Stall A-1"]);
  });

  it("keeps a chosen facility on the list when the last stall with it is taken", async () => {
    await show([plan("A", stall("A-1", { features: ["power"] }), stall("A-2"))]);
    await press("Find my best stall");
    const power = STALL_FEATURE_LABELS.power;
    await press(power);
    expect(picks()).toEqual(["Stall A-1"]);
    await show([plan("A", stall("A-1", { features: ["power"], status: "reserved" }), stall("A-2"))]);
    expect(picks()).toEqual([]);
    await press(power);
    expect(picks()).toEqual(["Stall A-2"]);
  });

  it("stays open and says so when the last free stall is taken", async () => {
    await show([plan("A", stall("A-1"))]);
    await press("Find my best stall");
    await show([plan("A", stall("A-1", { status: "sold" }))]);
    expect(box.textContent).toContain("No stalls are free right now.");
  });

  it("is not offered when no stall is free", async () => {
    await show([plan("A", stall("A-1", { status: "sold" }))]);
    expect(box.innerHTML).toBe("");
  });
});
