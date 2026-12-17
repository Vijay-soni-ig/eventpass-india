import { beforeEach, describe, expect, it, vi } from "vitest";
import { focusMainContent, installSkipLink } from "./skipLink";

describe("skip link", () => {
  beforeEach(() => {
    document.body.innerHTML = `<a class="skip-link" href="#root">Skip to main content</a>
      <div id="root"><header><a href="/">Home</a></header><main><h1>Events</h1></main></div>`;
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("moves focus to the page's main region, not the header", () => {
    expect(focusMainContent()).toBe(true);
    const main = document.querySelector("main")!;
    expect(document.activeElement).toBe(main);
    expect(main.getAttribute("tabindex")).toBe("-1");
  });

  it("keeps a tabindex the page already set", () => {
    document.querySelector("main")!.setAttribute("tabindex", "0");
    focusMainContent();
    expect(document.querySelector("main")!.getAttribute("tabindex")).toBe("0");
  });

  it("falls back to the link's own target when the page has no main region", () => {
    document.querySelector("main")!.remove();
    expect(focusMainContent()).toBe(false);
  });

  it("handles a click on the skip link", () => {
    installSkipLink(document);
    const link = document.querySelector<HTMLAnchorElement>("a.skip-link")!;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(document.querySelector("main"));
  });
});
