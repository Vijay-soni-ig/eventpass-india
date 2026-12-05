import { expect, type Page } from "@playwright/test";

/** Picks from one of the searchable location dropdowns (Country, State or City) by typing and choosing the match. */
export async function pickLocation(page: Page, field: "Country" | "State" | "City", name: string) {
  const trigger = page.getByRole("combobox", { name: field, exact: true });
  await expect(trigger).toBeEnabled();
  await trigger.click();
  await page.getByRole("combobox", { name: /^Search/ }).fill(name);
  await page.getByRole("option", { name: new RegExp(`^${name}`) }).first().click();
}

/** Fills the whole place: country (when it is not India already), then state, then city. */
export async function pickPlace(page: Page, place: { country?: string; state: string; city: string }) {
  if (place.country) await pickLocation(page, "Country", place.country);
  await pickLocation(page, "State", place.state);
  await pickLocation(page, "City", place.city);
}
