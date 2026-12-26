import { describe, expect, it } from "vitest";
import { followerCountLabel, interestedCountLabel, savedCountLabel, organizerRatingLabel, ratingLabel } from "./socialProof";

describe("savedCountLabel", () => {
  it("hides small or missing counts", () => {
    expect(savedCountLabel(undefined)).toBeNull();
    expect(savedCountLabel(0)).toBeNull();
    expect(savedCountLabel(2)).toBeNull();
  });
  it("shows the count from 3", () => {
    expect(savedCountLabel(3)).toBe("3 saved");
    expect(savedCountLabel(999)).toBe("999 saved");
  });
  it("abbreviates thousands", () => {
    expect(savedCountLabel(1000)).toBe("1k saved");
    expect(savedCountLabel(1250)).toBe("1.2k saved");
  });
});

describe("interestedCountLabel", () => {
  it("hides small or missing counts", () => {
    expect(interestedCountLabel(undefined)).toBeNull();
    expect(interestedCountLabel(2)).toBeNull();
  });
  it("can show every count on the event page itself", () => {
    expect(interestedCountLabel(1, 1)).toBe("1 interested");
    expect(interestedCountLabel(0, 1)).toBeNull();
  });
  it("is exact below ten, then rounds down so it never overstates", () => {
    expect(interestedCountLabel(7)).toBe("7 interested");
    expect(interestedCountLabel(10)).toBe("10+ interested");
    expect(interestedCountLabel(297)).toBe("290+ interested");
    expect(interestedCountLabel(1250)).toBe("1.2k+ interested");
    expect(interestedCountLabel(2000)).toBe("2k+ interested");
  });
});

describe("followerCountLabel", () => {
  it("says nothing for none and reads naturally for one", () => {
    expect(followerCountLabel(0)).toBeNull();
    expect(followerCountLabel(1)).toBe("1 follower");
    expect(followerCountLabel(48)).toBe("40+ followers");
  });
});

describe("ratingLabel", () => {
  it("shows one decimal and counts people, and says nothing without a rating", () => {
    expect(ratingLabel(null)).toBeNull();
    expect(ratingLabel({ average: 4, count: 0 })).toBeNull();
    expect(ratingLabel({ average: 4, count: 1 })).toEqual({ average: "4.0", count: "1 rating", spoken: "Rated 4.0 out of 5 by 1 person who went" });
    expect(ratingLabel({ average: 4.6, count: 1280 })).toEqual({ average: "4.6", count: "1,280 ratings", spoken: "Rated 4.6 out of 5 by 1,280 people who went" });
  });
});

describe("organizerRatingLabel", () => {
  it("names the events only when there is more than one", () => {
    expect(organizerRatingLabel(null)).toBeNull();
    expect(organizerRatingLabel({ average: 4.7, count: 6, events: 1 })).toEqual({ average: "4.7", detail: "6 ratings", spoken: "Rated 4.7 out of 5 by 6 people who went" });
    expect(organizerRatingLabel({ average: 4, count: 340, events: 3 })).toEqual({ average: "4.0", detail: "340 ratings across 3 events", spoken: "Rated 4.0 out of 5 by 340 people who went to 3 events" });
  });
});
