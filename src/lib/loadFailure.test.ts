import { expect, it } from "vitest";
import { isLoadFailure } from "./loadFailure";

it("tells a part that could not be downloaded from one that broke", () => {
  expect(isLoadFailure(new TypeError("Failed to fetch dynamically imported module: https://x/assets/a.js"))).toBe(true); // Chrome
  expect(isLoadFailure(new TypeError("error loading dynamically imported module: https://x/assets/a.js"))).toBe(true); // Firefox
  expect(isLoadFailure(new TypeError("Importing a module script failed."))).toBe(true); // Safari
  expect(isLoadFailure(new Error("Unable to preload CSS for /assets/a.css"))).toBe(true); // Vite
  expect(isLoadFailure(new TypeError("Cannot read properties of undefined (reading 'name')"))).toBe(false);
});
