import { describe, expect, it } from "vitest";
import { blurb, buildCaption, hashtagsFor, placeText, posterFileName, whenText, wrapLines, xLength, type SocialEvent } from "./socialKit";

const event: SocialEvent = {
  id: "e1",
  title: "Pune Tech Summit",
  description: "A day of talks on cloud and AI. Bring your laptop and questions.",
  startDate: "2027-03-14",
  endDate: "2027-03-14",
  startTime: "10:00",
  venue: "Hall A",
  city: "Pune",
  category: "Technology",
};
const url = "https://exhibittix.com/event/e1";

describe("social kit text", () => {
  it("writes the date the way people say it", () => {
    expect(whenText(event)).toBe("Sun, 14 Mar 2027 at 10:00 am");
    expect(whenText({ startDate: "2027-03-14", endDate: "2027-03-16" })).toBe("14 to 16 Mar 2027");
    expect(whenText({ startDate: "2027-03-30", endDate: "2027-04-02" })).toBe("30 Mar to 2 Apr 2027");
    expect(whenText({ startDate: "2027-03-14" })).toBe("Sun, 14 Mar 2027");
    expect(whenText({ startDate: null })).toBe("");
  });

  it("names the place, or says online", () => {
    expect(placeText(event)).toBe("Hall A, Pune");
    expect(placeText({ venue: null, city: "Pune" })).toBe("Pune");
    expect(placeText({ online: true, city: "Pune" })).toBe("Online");
    expect(placeText({})).toBe("");
  });

  it("makes hashtags from city, category and title without repeats", () => {
    expect(hashtagsFor(event)).toEqual(["#Pune", "#Technology", "#PuneTechSummit"]);
    expect(hashtagsFor({ title: "Pune", city: "Pune", category: null })).toEqual(["#Pune"]);
  });

  it("takes the first sentence as the blurb and clips long ones", () => {
    expect(blurb(event.description)).toBe("A day of talks on cloud and AI.");
    expect(blurb("x".repeat(300), 50)).toHaveLength(50);
    expect(blurb(null)).toBe("");
  });

  it("builds a caption per platform, tagged with where it is posted", () => {
    const whatsapp = buildCaption("whatsapp", event, url);
    expect(whatsapp).toContain("*Pune Tech Summit*");
    expect(whatsapp).toContain("Book here: https://exhibittix.com/event/e1?utm_source=whatsapp");
    const instagram = buildCaption("instagram", event, url);
    expect(instagram).toContain("Tickets: link in bio");
    expect(instagram).not.toContain("http");
    expect(instagram).toContain("#Pune #Technology");
    const linkedin = buildCaption("linkedin", event, url);
    expect(linkedin).toContain("Register: https://exhibittix.com/event/e1?utm_source=linkedin");
    expect(linkedin.match(/#/g)?.length).toBe(3);
    expect(buildCaption("facebook", event, url)).toContain("utm_source=facebook");
  });

  it("keeps the X post inside 280 characters even for a very long title", () => {
    const long = { ...event, title: "A very long event name ".repeat(30) };
    const post = buildCaption("x", long, url);
    expect(xLength(post)).toBeLessThanOrEqual(280);
    expect(post).toContain("utm_source=x");
    expect(xLength(buildCaption("x", event, url))).toBeLessThanOrEqual(280);
  });

  it("wraps a title to the poster width and cuts it with an ellipsis past the last line", () => {
    const measure = (value: string) => value.length * 10;
    expect(wrapLines("one two three four", 100, 3, measure)).toEqual(["one two", "three four"]);
    expect(wrapLines("alpha beta gamma delta epsilon zeta", 100, 2, measure)).toEqual(["alpha beta", "gamma…"]);
    expect(wrapLines("", 100, 2, measure)).toEqual([]);
  });

  it("names the file after the event", () => {
    expect(posterFileName("Pune Tech Summit 2027!", "story")).toBe("pune-tech-summit-2027-story.png");
    expect(posterFileName("!!!", "wide")).toBe("event-wide.png");
  });
});
