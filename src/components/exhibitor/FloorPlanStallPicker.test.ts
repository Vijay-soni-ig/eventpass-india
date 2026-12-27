// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";

const hall = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock("@/components/floorplan/hallView3dSupport", () => ({
  canUseWebGL: () => true,
  retryHallView3D: () => undefined,
  HallView3D: (props: Record<string, unknown>) => {
    hall.props = props;
    return null;
  },
}));
vi.mock("@/components/floorplan/StallLocationInsights", () => ({ StallLocationInsights: () => null }));

import FloorPlanStallPicker from "./FloorPlanStallPicker";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class NoResize { observe() {} disconnect() {} unobserve() {} }
vi.stubGlobal("ResizeObserver", NoResize);
vi.stubGlobal("IntersectionObserver", undefined);
Element.prototype.scrollTo = () => undefined;
// The same on every computer: the 2D / 3D choice is remembered here, and forgotten before each test.
const storage = new Map<string, string>();
Object.defineProperty(window, "localStorage", {
  configurable: true,
  value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => void storage.set(key, value), removeItem: (key: string) => void storage.delete(key) },
});
if (!globalThis.CSS?.escape) vi.stubGlobal("CSS", { escape: (value: string) => value });

const stall = (id: string, over: Partial<PublicStallSummary> = {}): PublicStallSummary => ({ id, code: id.toUpperCase(), stallType: "standard", size: "3m x 3m", price: 5000, status: "available", ...over });
const plan = (...stalls: PublicStallSummary[]) =>
  ({
    id: "plan", name: "Hall A", canvasWidth: 800, canvasHeight: 600, backgroundUrl: null, elements: [],
    objects: stalls.map((s, i) => ({ id: `o-${s.id}`, stallId: s.id, x: i * 100, y: 0, width: 80, height: 80, rotation: 0, zIndex: i, labelVisible: true, stall: s })),
  }) as unknown as PublicFloorPlan;
const brand = { name: "Nova Tools", logoUrl: null, primaryColor: "#e11d48", secondaryColor: null };

type Props = ComponentProps<typeof FloorPlanStallPicker>;
let root: Root;
let box: HTMLElement;
const show = (props: Partial<Props> & { floorPlan: PublicFloorPlan }) => act(() => root.render(createElement(FloorPlanStallPicker, { onSelectStall: () => undefined, selecting: false, ...props })));
const button = (name: string | RegExp) =>
  Array.from(box.querySelectorAll("button")).find((b) => {
    const label = b.getAttribute("aria-label") ?? b.textContent ?? "";
    return typeof name === "string" ? label.trim() === name : name.test(label);
  });
const press = (name: string | RegExp) => {
  const found = button(name);
  if (!found) throw new Error(`No button ${name}`);
  act(() => found.click());
};
const card = () => box.querySelector('section[aria-label$="details"]');

beforeEach(() => {
  storage.clear();
  hall.props = null;
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe("FloorPlanStallPicker", () => {
  it("opens an available stall and reserves it only from its details", () => {
    const onSelectStall = vi.fn();
    show({ floorPlan: plan(stall("a1")), onSelectStall });
    press(/^Stall A1,/);
    expect(onSelectStall).not.toHaveBeenCalled();
    expect(card()?.textContent).toContain("Standard stall · 3m x 3m");
    press("Reserve this stall");
    expect(onSelectStall).toHaveBeenCalledWith("a1");
  });

  it("offers to switch while they hold a stall, and to carry on with their own", () => {
    const onContinue = vi.fn();
    const onSelectStall = vi.fn();
    const reserveLabels = { action: "Switch to this stall", busy: "Switching...", note: "Stall A1 is released once this one is yours." };
    show({ floorPlan: plan(stall("a1", { status: "reserved" }), stall("a2")), mineStallIds: ["a1"], onContinue, onSelectStall, reserveLabels });
    press(/^Stall A2,/);
    expect(card()?.textContent).toContain("Stall A1 is released once this one is yours.");
    press("Switch to this stall");
    expect(onSelectStall).toHaveBeenCalledWith("a2");
    press(/^Stall A1,/);
    press("Review and pay");
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("says who is on a sold stall and offers nothing to reserve there", () => {
    show({ floorPlan: plan(stall("a1", { status: "sold", exhibitor: { name: "Acme Foods", logoUrl: null, products: null } as PublicStallSummary["exhibitor"] })) });
    press(/^Stall A1,/);
    expect(card()?.textContent).toContain("Acme Foods");
    expect(button("Reserve this stall")).toBeUndefined();
  });

  it("keeps the details open and says so when somebody else takes the stall", () => {
    show({ floorPlan: plan(stall("a1")) });
    press(/^Stall A1,/);
    show({ floorPlan: plan(stall("a1", { status: "reserved" })) });
    expect(card()?.textContent).toContain("Another exhibitor just reserved this stall.");
    expect(button("Reserve this stall")).toBeUndefined();
  });

  it("finds the exhibitor's own stall, with the brand on it and no waitlist for it", () => {
    show({
      floorPlan: plan(stall("a1"), stall("b2", { status: "reserved" })), mineStallIds: ["b2"], brand, readOnly: true, readOnlyNote: "You already hold a stall.",
      waitlist: { entries: [], pending: false, onJoin: () => undefined, onLeave: () => undefined },
    });
    press("Show my stall");
    expect(card()?.textContent).toContain("Your stall");
    expect(card()?.textContent).toContain("You already hold a stall.");
    expect(button("Join the waitlist")).toBeUndefined();
    expect(button(/See it with my brand in 3D/)).toBeDefined();
  });

  it("explains why a stall cannot be reserved instead of offering it", () => {
    show({ floorPlan: plan(stall("a1")), readOnly: true, readOnlyNote: "Complete KYC to book a stall." });
    press(/^Stall A1,/);
    expect(card()?.textContent).toContain("Complete KYC to book a stall.");
    expect(button("Reserve this stall")).toBeUndefined();
  });

  it("does not make the 3D hall draw everything again when its page only renders again", () => {
    const floorPlan = plan(stall("a1"), stall("b2", { status: "sold" }));
    const props = () => ({ floorPlan, mineStallIds: ["b2"], brand: { ...brand }, waitlist: { entries: [{ stallId: "a1", status: "waiting" as const, position: 1 }], pending: false, onJoin: () => undefined, onLeave: () => undefined } });
    show(props());
    press("3D");
    const before = hall.props!;
    show(props());
    const after = hall.props!;
    expect(after).not.toBe(before);
    for (const key of ["floorPlan", "view", "disabledStallIds", "canSelect", "emphasis", "preview"]) expect(after[key], key).toBe(before[key]);
    // The exhibitor's own stall wears their brand without a flight to it.
    expect(after.preview).toMatchObject({ stallId: "b2", name: "Nova Tools", token: 0 });
  });

  it("clears the filters that hide a stall it is asked to show", () => {
    show({ floorPlan: plan(stall("a1"), stall("b2", { status: "sold" })), mineStallIds: ["b2"] });
    act(() => box.querySelector<HTMLElement>('[role="switch"], [role="checkbox"], input[type="checkbox"]')!.click());
    expect(button(/^Stall B2,/)?.disabled).toBe(true);
    press("Show my stall");
    expect(card()?.getAttribute("aria-label")).toBe("Stall B2 details");
    expect(button(/^Stall B2,/)?.disabled).toBe(false);
  });

  it("goes through the exhibitor's stalls when they have several", () => {
    show({ floorPlan: plan(stall("a1", { status: "sold" }), stall("b2", { status: "sold" }), stall("c3")), mineStallIds: ["a1", "b2"] });
    press("Show my stalls");
    expect(card()?.getAttribute("aria-label")).toBe("Stall A1 details");
    press("Show my next stall");
    expect(card()?.getAttribute("aria-label")).toBe("Stall B2 details");
    press("Show my next stall");
    expect(card()?.getAttribute("aria-label")).toBe("Stall A1 details");
  });

  it("answers a request to show a stall once, also when its hall is opened again later", () => {
    const props = { floorPlan: plan(stall("a1"), stall("b2")), focusStall: { stallId: "b2", token: 1 } };
    show(props);
    expect(card()?.getAttribute("aria-label")).toBe("Stall B2 details");
    act(() => root.unmount());
    root = createRoot(box);
    show(props);
    expect(card()).toBeNull();
    show({ ...props, focusStall: { stallId: "b2", token: 2 } });
    expect(card()).not.toBeNull();
  });

  it("takes the brand off again when the details it was tried from close", () => {
    show({ floorPlan: plan(stall("a1"), stall("b2", { status: "sold" })), mineStallIds: ["b2"], brand });
    press("Show my stall");
    press(/See it with my brand in 3D/);
    expect(hall.props?.preview).toMatchObject({ stallId: "b2", token: expect.any(Number) });
    expect((hall.props?.preview as { token: number }).token).toBeGreaterThan(0);
    press("Close stall details");
    expect(hall.props?.preview).toMatchObject({ stallId: "b2", token: 0 });
    // Closed with the keyboard while in 3D: back on the 2D / 3D switch, not on the colours before it.
    expect(document.activeElement?.textContent).toBe("3D");
  });
});
