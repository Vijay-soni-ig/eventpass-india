// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({ participations: [] as unknown[], focus: null as unknown }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/hooks/exhibitor/useBusiness", () => ({ useBusiness: () => ({ data: { id: "b1", kycWorkflowStatus: "verified" }, isLoading: false }) }));
vi.mock("@/hooks/exhibitor/useParticipations", () => ({ useParticipations: () => ({ data: data.participations, isLoading: false }) }));
vi.mock("@/components/exhibitor/ParticipationStallMap", () => ({
  ParticipationStallMap: ({ focusStall }: { focusStall: unknown }) => {
    data.focus = focusStall;
    return createElement("p", null, "the map");
  },
}));

import Stalls from "./Stalls";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLElement;
const show = () => act(() => root.render(createElement(MemoryRouter, null, createElement(Stalls))));
const openTab = (name: RegExp) => {
  const tab = Array.from(box.querySelectorAll<HTMLElement>('[role="tab"]')).find((t) => name.test(t.textContent ?? ""))!;
  act(() => tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
};
const participation = (stalls: unknown[]) => ({ id: "p1", exhibitionId: "x1", status: "confirmed", exhibition: { name: "Expo" }, stalls });

beforeEach(() => {
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe("the exhibitor's Stalls page", () => {
  it("shows only the empty message while there are no stalls", () => {
    data.participations = [participation([])];
    show();
    openTab(/My stalls/);
    expect(box.textContent).toContain("No stalls yet");
    expect(box.querySelector("table")).toBeNull();
    expect(box.textContent).not.toContain("rows.length");
  });

  it("lists the stalls without the empty message, and opens one on the map", () => {
    data.participations = [participation([{ id: "s1", code: "A-1", stallType: "standard", size: "3x3", price: 100, status: "sold" }])];
    show();
    openTab(/My stalls/);
    expect(box.querySelector("table")?.textContent).toContain("A-1");
    expect(box.textContent).not.toContain("No stalls yet");
    act(() => box.querySelector<HTMLElement>('[aria-label="Show stall A-1 on the map"]')!.click());
    expect(box.textContent).toContain("the map");
    expect(data.focus).toMatchObject({ stallId: "s1" });
  });
});
