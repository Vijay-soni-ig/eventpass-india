import { describe, expect, it } from "vitest";
import { showsCategoryStrip } from "./categoryStrip";

describe("showsCategoryStrip", () => {
  it("shows on browsing pages", () => {
    for (const path of ["/", "/events", "/exhibitions", "/event/abc", "/about", "/organizers", "/accounting-expo"]) {
      expect(showsCategoryStrip(path), path).toBe(true);
    }
  });
  it("hides while signing in, paying or managing the account", () => {
    for (const path of ["/auth", "/forgot-password", "/reset-password", "/account/settings", "/my-tickets", "/my-tickets/event/t1", "/notifications", "/event/abc/tickets", "/event/abc/register"]) {
      expect(showsCategoryStrip(path), path).toBe(false);
    }
  });
});
