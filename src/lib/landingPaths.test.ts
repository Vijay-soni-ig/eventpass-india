import { describe, expect, it } from "vitest";
import { citySlugFromName, landingPath } from "./landingPaths";
import { getDefaultRobots } from "./seo";

describe("landing page addresses", () => {
  it("builds the three shapes", () => {
    expect(landingPath("pune", null)).toBe("/events/in/pune");
    expect(landingPath(null, "music")).toBe("/events/category/music");
    expect(landingPath("pune", "music")).toBe("/events/in/pune/music");
  });

  it("turns a city name into the slug the server uses", () => {
    expect(citySlugFromName("Pune")).toBe("pune");
    expect(citySlugFromName(" Navi Mumbai ")).toBe("navi-mumbai");
    expect(citySlugFromName("Dadra & Nagar Haveli")).toBe("dadra-and-nagar-haveli");
  });

  it("are indexable by default, unlike a random events sub-path", () => {
    expect(getDefaultRobots("/events/in/pune")).toBe("index,follow");
    expect(getDefaultRobots("/events/in/pune/music")).toBe("index,follow");
    expect(getDefaultRobots("/events/category/music")).toBe("index,follow");
    expect(getDefaultRobots("/events/in/pune/music/extra")).toBe("noindex,nofollow");
  });
});
