import { describe, expect, it } from "vitest";
import { eventCoverPhotoSources, pickEventCoverPhoto } from "./eventCoverPhoto";

describe("pickEventCoverPhoto", () => {
  it("matches category words first", () => {
    expect(pickEventCoverPhoto("Fashion", "EXHIBITION")).toBe("fashion");
    expect(pickEventCoverPhoto("Food & Lifestyle", "EXHIBITION")).toBe("food");
    expect(pickEventCoverPhoto("Technology", "EXHIBITION")).toBe("technology");
    expect(pickEventCoverPhoto("Healthcare", "EXHIBITION")).toBe("conference");
    expect(pickEventCoverPhoto("Education", null)).toBe("education");
  });
  it("falls back to the event type, then a general photo", () => {
    expect(pickEventCoverPhoto(null, "EXHIBITION")).toBe("exhibition");
    expect(pickEventCoverPhoto("Something new", "WORKSHOP")).toBe("workshop");
    expect(pickEventCoverPhoto(undefined, "OTHER")).toBe("general");
    expect(pickEventCoverPhoto(null, null)).toBe("general");
  });
  it("accepts a category object and ignores odd values instead of throwing", () => {
    expect(pickEventCoverPhoto({ name: "Fashion" }, null)).toBe("fashion");
    expect(pickEventCoverPhoto({ name: null }, "EXHIBITION")).toBe("exhibition");
    expect(pickEventCoverPhoto({} as never, null)).toBe("general");
    expect(pickEventCoverPhoto(42 as never, "CONFERENCE")).toBe("conference");
  });
  it("builds the public paths", () => {
    expect(eventCoverPhotoSources("food").src).toBe("/event-covers/food-960.webp");
    expect(eventCoverPhotoSources("food").srcSet).toMatch(/food-480\.webp 480w/);
  });
});
