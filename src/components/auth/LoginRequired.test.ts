// @vitest-environment jsdom
import { createElement, act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ value: { user: null as unknown, loading: false } }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth.value }));
vi.mock("@/components/layout/Header", () => ({ default: () => null }));
vi.mock("@/components/layout/Footer", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthPanel", () => ({ AuthPanel: () => createElement("div", { "data-testid": "auth-panel" }) }));

import { LoginRequired } from "./LoginRequired";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      createElement(MemoryRouter, { initialEntries: ["/event/abc/tickets"] },
        createElement(Routes, null,
          createElement(Route, {
            path: "/event/:id/tickets",
            element: createElement(LoginRequired, { action: "buy tickets", children: createElement("p", { "data-testid": "booking" }, "booking page") }),
          }),
          createElement(Route, { path: "/event/:id", element: createElement("p", { "data-testid": "event-page" }, "event page") }),
        )),
    );
  });
  return { unmount: () => act(() => root.unmount()) };
}

describe("LoginRequired", () => {
  afterEach(() => { document.body.innerHTML = ""; });

  it("shows the booking page to a signed-in user", () => {
    auth.value = { user: { id: "u1" }, loading: false };
    const { unmount } = render();
    expect(document.querySelector("[data-testid=booking]")).not.toBeNull();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    unmount();
  });

  it("shows a login popup, and none of the booking page, to a guest", async () => {
    auth.value = { user: null, loading: false };
    const { unmount } = render();
    expect(document.querySelector("[data-testid=booking]")).toBeNull();
    const dialog = document.querySelector("[role=dialog]");
    expect(dialog?.textContent).toContain("Log in to buy tickets");
    // The login form is loaded on demand, so it appears a moment after the popup.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.querySelector("[data-testid=auth-panel]")).not.toBeNull();
    unmount();
  });

  it("shows neither while the session is still being checked", () => {
    auth.value = { user: null, loading: true };
    const { unmount } = render();
    expect(document.querySelector("[data-testid=booking]")).toBeNull();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    unmount();
  });

  it("closing the popup goes back to the event page", () => {
    auth.value = { user: null, loading: false };
    const { unmount } = render();
    act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.querySelector("[data-testid=event-page]")).not.toBeNull();
    unmount();
  });
});
