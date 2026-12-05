import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const exhibitionState: { data: { eventId: string | null } | undefined; isLoading: boolean } = { data: undefined, isLoading: false };

vi.mock("@/hooks/usePublicExhibitions", () => ({ usePublicExhibition: () => exhibitionState }));
vi.mock("@/components/layout/Header", () => ({ default: () => null }));
vi.mock("@/components/layout/Footer", () => ({ default: () => null }));
vi.mock("./ExhibitionDetail", () => ({ default: () => createElement("div", { "data-testid": "legacy-page" }, "legacy page") }));

import LegacyExhibitionRoute from "./LegacyExhibitionRoute";

let container: HTMLDivElement;
let root: Root;

function Probe() {
  const location = useLocation();
  return createElement("div", { "data-testid": "where" }, `${location.pathname}${location.search}${location.hash}`);
}

async function visit(url: string) {
  await act(async () => {
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [url] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: "/exhibition/:id", element: createElement(LegacyExhibitionRoute) }),
          createElement(Route, { path: "/exhibition/:id/exhibit", element: createElement(LegacyExhibitionRoute) }),
          createElement(Route, { path: "*", element: createElement(Probe) })
        )
      )
    );
  });
  await act(async () => {});
}

const where = () => container.querySelector('[data-testid="where"]')?.textContent;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  exhibitionState.data = undefined;
  exhibitionState.isLoading = false;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("LegacyExhibitionRoute", () => {
  it("sends an exhibition that belongs to an event to the one event page", async () => {
    exhibitionState.data = { eventId: "evt-9" };
    await visit("/exhibition/ex-1");
    expect(where()).toBe("/event/evt-9");
  });

  it("turns /exhibit into ?exhibit=1 and keeps the query string and hash", async () => {
    exhibitionState.data = { eventId: "evt-9" };
    await visit("/exhibition/ex-1/exhibit?registration=r1#top");
    expect(where()).toBe("/event/evt-9?registration=r1&exhibit=1#top");
  });

  it("keeps a ticket choice when forwarding", async () => {
    exhibitionState.data = { eventId: "evt-9" };
    await visit("/exhibition/ex-1?ticket=t-5");
    expect(where()).toBe("/event/evt-9?ticket=t-5");
  });

  it("shows a loading shell while it is working it out, and never flashes the old page", async () => {
    exhibitionState.isLoading = true;
    await visit("/exhibition/ex-1");
    expect(container.querySelector('[data-testid="legacy-page"]')).toBeNull();
    expect(where()).toBeUndefined();
  });

  it("only uses the old page for a record with no event behind it", async () => {
    exhibitionState.data = { eventId: null };
    await visit("/exhibition/orphan");
    await act(async () => {});
    expect(container.querySelector('[data-testid="legacy-page"]')).not.toBeNull();
  });

  it("falls through to the old page when the id is not an exhibition (it resolves standalone events itself)", async () => {
    exhibitionState.data = undefined;
    await visit("/exhibition/some-event-id");
    await act(async () => {});
    expect(container.querySelector('[data-testid="legacy-page"]')).not.toBeNull();
  });
});
