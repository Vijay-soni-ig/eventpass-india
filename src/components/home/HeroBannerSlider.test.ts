import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { HeroBannerSlider, type HeroSlide } from "./HeroBannerSlider";

// React expects this flag when updates are wrapped in act().
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const slides: HeroSlide[] = [
  { id: "a", imageUrl: "/uploads/a.png", alt: "First event", eventId: "evt-1" },
  { id: "b", imageUrl: "/uploads/b.png", alt: "Second event", eventId: "evt-2" },
  { id: "c", imageUrl: "/uploads/c.png", alt: "Third event", href: "/events" },
];

let container: HTMLDivElement;
let root: Root;

function mount(props: Partial<Parameters<typeof HeroBannerSlider>[0]> = {}, list: HeroSlide[] = slides) {
  act(() => {
    root.render(createElement(MemoryRouter, null, createElement(HeroBannerSlider, { slides: list, intervalMs: 1000, ...props })));
  });
}

const visibleSlide = () => Array.from(container.querySelectorAll('[role="group"][aria-roledescription="slide"]')).find((el) => el.getAttribute("aria-hidden") === "false");
const click = (el: Element | null | undefined) => act(() => void (el as HTMLElement).click());

function stubReducedMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({ matches: reduce && query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
}

beforeEach(() => {
  vi.useFakeTimers();
  stubReducedMotion(false);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("HeroBannerSlider", () => {
  it("renders nothing without slides", () => {
    mount({}, []);
    expect(container.innerHTML).toBe("");
  });

  it("sells the event: name, day, place, price and one button, all read from the event", () => {
    mount({}, [{ ...slides[0], tag: "Featured this week", event: { title: "First event", startDate: "2027-01-09T00:00:00.000Z", venue: "Riverfront", city: "Ahmedabad", price: "From ₹199" } }, slides[2]]);
    const text = visibleSlide()?.textContent ?? "";
    for (const part of ["Featured this week", "First event", "9 Jan 2027", "Riverfront, Ahmedabad", "From ₹199", "Book now"]) expect(text).toContain(part);
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/event/evt-1", "/events"]);
    expect(container.querySelector("input")).toBeNull();
  });

  it("does not offer to book what cannot be booked", () => {
    mount({}, [{ ...slides[0], event: { title: "Full", startDate: null, venue: null, city: null, price: "Sold out" } }]);
    expect(visibleSlide()?.textContent).toContain("See the event");
    expect(visibleSlide()?.textContent).not.toContain("Book now");
  });

  it("labels a paid placement as sponsored and no other", () => {
    mount({}, [{ ...slides[0], sponsored: true }, slides[1]]);
    const labels = container.querySelectorAll("[data-sponsored-label]");
    expect(labels).toHaveLength(1);
    expect(labels[0].textContent).toBe("Sponsored");
    expect(labels[0].closest('[role="group"]')?.getAttribute("aria-label")).toBe("1 of 2");
  });

  it("loads only the first picture eagerly", () => {
    mount();
    const images = Array.from(container.querySelectorAll("img"));
    expect(images[0].getAttribute("loading")).toBe("eager");
    expect(images[1].getAttribute("loading")).toBe("lazy");
  });

  it("moves with the arrows and dots, wrapping around, and keeps hidden slides out of the tab order", () => {
    mount();
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("1 of 3");
    click(container.querySelector('button[aria-label="Next banner"]'));
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("2 of 3");
    click(container.querySelector('button[aria-label="Previous banner"]'));
    click(container.querySelector('button[aria-label="Previous banner"]'));
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("3 of 3");
    click(container.querySelector('button[aria-label="Show banner 2 of 3"]'));
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("2 of 3");
    const links = Array.from(container.querySelectorAll("a"));
    expect(links.map((a) => a.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("advances by itself, and stops when paused", () => {
    mount();
    act(() => void vi.advanceTimersByTime(1000));
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("2 of 3");
    click(container.querySelector('button[aria-label="Pause banner slideshow"]'));
    act(() => void vi.advanceTimersByTime(5000));
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("2 of 3");
    click(container.querySelector('button[aria-label="Play banner slideshow"]'));
    act(() => void vi.advanceTimersByTime(1000));
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("3 of 3");
  });

  it("pauses while the pointer is over it", () => {
    mount();
    const region = container.querySelector("section") as HTMLElement;
    act(() => void region.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })));
    act(() => void region.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false })));
    act(() => void vi.advanceTimersByTime(4000));
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("1 of 3");
  });

  it("never moves by itself for people who prefer reduced motion, and offers no pause control", () => {
    stubReducedMotion(true);
    mount();
    act(() => void vi.advanceTimersByTime(10_000));
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("1 of 3");
    expect(container.querySelector('button[aria-label="Pause banner slideshow"]')).toBeNull();
    // They can still move it themselves.
    click(container.querySelector('button[aria-label="Next banner"]'));
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("2 of 3");
  });

  it("shows no controls for a single banner", () => {
    mount({}, [slides[0]]);
    expect(container.querySelector('button[aria-label="Next banner"]')).toBeNull();
    expect(container.querySelectorAll("img")).toHaveLength(1);
  });

  it("falls back to the first slide when the set shrinks", () => {
    mount();
    click(container.querySelector('button[aria-label="Show banner 3 of 3"]'));
    mount({}, [slides[0], slides[1]]);
    expect(visibleSlide()?.getAttribute("aria-label")).toBe("1 of 2");
  });
});
