import { describe, expect, it } from "vitest";
import { landingPath } from "./landingPaths";
import { getDefaultRobots } from "./seo";

describe("landing page addresses", () => {
  it("builds the three shapes", () => {
    expect(landingPath("pune", null)).toBe("/events/in/pune");
    expect(landingPath(null, "music")).toBe("/events/category/music");
    expect(landingPath("pune", "music")).toBe("/events/in/pune/music");
  });

  it("are indexable by default, unlike a random events sub-path", () => {
    expect(getDefaultRobots("/events/in/pune")).toBe("index,follow");
    expect(getDefaultRobots("/events/in/pune/music")).toBe("index,follow");
    expect(getDefaultRobots("/events/category/music")).toBe("index,follow");
    expect(getDefaultRobots("/events/in/pune/music/extra")).toBe("noindex,nofollow");
  });
});
