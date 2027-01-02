// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthPanel } from "./AuthPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ signIn: vi.fn(), signUp: vi.fn(), signInWithGoogle: vi.fn(), completeTwoFactor: vi.fn() }) }));

let root: Root;

async function open(tab: "login" | "signup", clientId: string | null, userType: "visitor" | "exhibitor" = "visitor") {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ clientId }), { status: 200, headers: { "Content-Type": "application/json" } })));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  root = createRoot(container);
  act(() => {
    root.render(createElement(QueryClientProvider, { client }, createElement(MemoryRouter, null,
      createElement(AuthPanel, { initialTab: tab, initialUserType: userType, onAuthenticated: () => undefined }))));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
  return container;
}

/** The order the given parts come in on the page. */
const order = (container: HTMLElement, selectors: string[]) =>
  selectors
    .map((s) => ({ s, el: container.querySelector(s)! }))
    .sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(({ s }) => s);

const GOOGLE = "[data-testid=google-sign-in]";

describe("AuthPanel", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize: vi.fn(), renderButton: vi.fn() } } };
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    delete (window as { google?: unknown }).google;
    document.head.querySelectorAll("script").forEach((s) => s.remove());
    document.body.innerHTML = "";
  });

  it("puts Google above the email and password when logging in", async () => {
    const parts = [GOOGLE, "[role=separator]", "#login-email"];
    expect(order(await open("login", "abc"), parts)).toEqual(parts);
  });

  it("asks for what Google can't give first, then Google, then the email form", async () => {
    const parts = ["#visitor", "#signup-company", "#signup-phone", "#signup-terms", GOOGLE, "[role=separator]", "#signup-name", "#signup-email"];
    const container = await open("signup", "abc", "exhibitor");
    expect(order(container, parts)).toEqual(parts);
    expect(container.querySelectorAll("#signup-terms")).toHaveLength(1);
    expect(container.querySelector(GOOGLE)!.closest("[inert]")).not.toBeNull();
  });

  it("keeps the terms next to the Create account button when Google is off", async () => {
    const parts = ["#signup-name", "#signup-confirm-password", "#signup-terms", "button[type=submit]"];
    const container = await open("signup", null);
    expect(order(container, parts)).toEqual(parts);
    expect(container.querySelector("[role=separator]")).toBeNull();
  });

  it("drops the button and the \"or\" line when Google's script is blocked", async () => {
    delete (window as { google?: unknown }).google;
    const container = await open("login", "abc");
    expect(container.querySelector(GOOGLE)).not.toBeNull();
    await act(async () => {
      document.head.querySelector("script[src*='accounts.google.com']")!.dispatchEvent(new Event("error"));
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(container.querySelector(GOOGLE)).toBeNull();
    expect(container.querySelector("[role=separator]")).toBeNull();
    expect(container.querySelector("#login-email")).not.toBeNull();
  });
});
