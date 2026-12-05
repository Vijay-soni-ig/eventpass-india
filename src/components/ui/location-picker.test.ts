import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom lacks a few browser APIs the dropdown's list relies on.
class StubResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = StubResizeObserver;
Element.prototype.scrollIntoView = () => {};
Element.prototype.hasPointerCapture = () => false;
Element.prototype.releasePointerCapture = () => {};

const STATES: Record<string, Array<{ code: string; name: string }>> = {
  IN: [
    { code: "GJ", name: "Gujarat" },
    { code: "MH", name: "Maharashtra" },
  ],
  SG: [],
};
const CITIES: Record<string, string[]> = {
  "IN:GJ": ["Ahmedabad", "Surat", "Vadodara"],
  "IN:MH": ["Mumbai", "Pune"],
  "SG:": ["Singapore"],
};

vi.mock("@/hooks/useLocations", () => ({
  useCountries: () => ({
    data: [
      { code: "IN", name: "India" },
      { code: "SG", name: "Singapore" },
    ],
    isLoading: false,
  }),
  useStates: (code?: string) => ({ data: code ? STATES[code] : undefined, isLoading: false, isSuccess: !!code }),
  useCities: (code?: string, state?: string, enabled = true) => ({
    data: code && enabled ? CITIES[`${code}:${state ?? ""}`] : undefined,
    isLoading: false,
  }),
}));

import { LocationPicker, type LocationValue } from "./location-picker";

let container: HTMLDivElement;
let root: Root;
let latest: LocationValue;

function Harness({ initial }: { initial: LocationValue }) {
  const [value, setValue] = useState(initial);
  latest = value;
  return createElement(LocationPicker, { value, onChange: setValue, required: { state: true, city: true } });
}

function mount(initial: LocationValue) {
  act(() => {
    root.render(createElement(Harness, { initial }));
  });
}

const trigger = (name: string) => container.querySelector(`button[role="combobox"][aria-label="${name}"]`) as HTMLButtonElement;

const listbox = () => document.body.querySelector('[role="listbox"]');

/** Lets pending timers and animations run until `done()` holds (popovers mount and unmount asynchronously). */
async function until(done: () => boolean, what: string) {
  for (let i = 0; i < 100; i += 1) {
    if (done()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

async function open(name: string) {
  // Never start opening while the previous list is still closing.
  await until(() => !listbox(), "the previous list to close");
  // A click that lands while the previous popover is still tearing down can be swallowed, so click again until it opens.
  for (let attempt = 0; attempt < 5 && !listbox(); attempt += 1) {
    if (trigger(name).getAttribute("aria-expanded") !== "true") {
      await act(async () => void trigger(name).click());
    }
    for (let i = 0; i < 10 && !listbox(); i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
  }
  await until(() => !!listbox(), `the ${name} list to open`);
}

const options = () => Array.from(document.body.querySelectorAll('[role="option"]')).map((o) => o.textContent?.trim());

async function choose(label: string) {
  const item = Array.from(document.body.querySelectorAll('[role="option"]')).find((o) => o.textContent?.trim() === label) as HTMLElement | undefined;
  expect(item, `option ${label}`).toBeTruthy();
  await act(async () => void item!.click());
  await until(() => !listbox(), "the list to close");
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

describe("LocationPicker", () => {
  it("starts with the state and city disabled until a country is chosen", () => {
    mount({ country: "", state: "", city: "" });
    expect(trigger("State").disabled).toBe(true);
    expect(trigger("City").disabled).toBe(true);
    expect(trigger("State").textContent).toContain("Choose a country first");
  });

  it("lists only the chosen country's states, then only that state's cities", async () => {
    mount({ country: "", state: "", city: "" });
    await open("Country");
    expect(options()).toEqual(["India", "Singapore"]);
    await choose("India");
    expect(latest).toEqual({ country: "India", state: "", city: "" });

    expect(trigger("City").disabled).toBe(true);
    expect(trigger("City").textContent).toContain("Choose a state first");

    await open("State");
    expect(options()).toEqual(["Gujarat", "Maharashtra"]);
    await choose("Gujarat");
    expect(latest).toEqual({ country: "India", state: "Gujarat", city: "" });

    await open("City");
    expect(options()).toEqual(["Ahmedabad", "Surat", "Vadodara"]);
    await choose("Surat");
    expect(latest).toEqual({ country: "India", state: "Gujarat", city: "Surat" });
  });

  it("clears the state and city when the country changes, and the city when the state changes", async () => {
    mount({ country: "India", state: "Gujarat", city: "Surat" });
    await open("State");
    await choose("Maharashtra");
    expect(latest).toEqual({ country: "India", state: "Maharashtra", city: "" });

    await open("Country");
    await choose("Singapore");
    expect(latest).toEqual({ country: "Singapore", state: "", city: "" });
  });

  it("goes straight from country to city when the country has no states", async () => {
    mount({ country: "Singapore", state: "", city: "" });
    expect(trigger("State").disabled).toBe(true);
    expect(trigger("State").textContent).toContain("No states here");
    expect(trigger("City").disabled).toBe(false);
    await open("City");
    expect(options()).toEqual(["Singapore"]);
  });

  it("shows a saved value that is not in the list instead of hiding it", () => {
    mount({ country: "India", state: "Gujarat", city: "Old Spelling Town" });
    expect(trigger("City").textContent).toContain("Old Spelling Town");
  });

  it("narrows the list as you type and offers a town the list does not know", async () => {
    mount({ country: "India", state: "Gujarat", city: "" });
    await open("City");
    const input = document.body.querySelector('input[placeholder="Search or type a city"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(input, "vado");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(options()).toContain("Vadodara");
    expect(options()).not.toContain("Surat");

    await act(async () => {
      setter.call(input, "Tinytown");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(options()).toEqual(["Use “Tinytown”"]);
    const custom = document.body.querySelector('[role="option"]') as HTMLElement;
    await act(async () => void custom.click());
    expect(latest.city).toBe("Tinytown");
  });
});
