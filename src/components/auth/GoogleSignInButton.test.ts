// @vitest-environment jsdom
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GoogleSignInButton } from "./GoogleSignInButton";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(onCredential: (credential: string) => void) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot(container);
  act(() => {
    root.render(createElement(QueryClientProvider, { client }, createElement(GoogleSignInButton, { onCredential, text: "signin_with" })));
  });
  return { container, unmount: () => act(() => root.unmount()) };
}

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 100)); });

describe("GoogleSignInButton", () => {
  const initialize = vi.fn();
  const renderButton = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
    initialize.mockReset();
    renderButton.mockReset();
    // With the Google script already present the component doesn't try to download it.
    (window as unknown as { google: unknown }).google = { accounts: { id: { initialize, renderButton } } };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as { google?: unknown }).google;
    document.body.innerHTML = "";
  });

  it("renders nothing when the server has no Google client id", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ clientId: null }), { status: 200, headers: { "Content-Type": "application/json" } })));
    const { container, unmount } = mount(() => undefined);
    await settle();
    expect(container.querySelector("[data-testid=google-sign-in]")).toBeNull();
    expect(initialize).not.toHaveBeenCalled();
    unmount();
  });

  it("starts Google's button with the configured client id and passes the credential on", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ clientId: "abc.apps.googleusercontent.com" }), { status: 200, headers: { "Content-Type": "application/json" } })));
    const onCredential = vi.fn();
    const { container, unmount } = mount(onCredential);
    await settle();
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(initialize.mock.calls[0][0].client_id).toBe("abc.apps.googleusercontent.com");
    expect(renderButton).toHaveBeenCalledTimes(1);
    expect(renderButton.mock.calls[0][1]).toMatchObject({ text: "signin_with", theme: "outline" });
    expect(container.querySelector("[data-testid=google-sign-in]")).not.toBeNull();

    initialize.mock.calls[0][0].callback({ credential: "signed-token" });
    expect(onCredential).toHaveBeenCalledWith("signed-token");
    initialize.mock.calls[0][0].callback({});
    expect(onCredential).toHaveBeenCalledTimes(1);
    unmount();
  });
});
