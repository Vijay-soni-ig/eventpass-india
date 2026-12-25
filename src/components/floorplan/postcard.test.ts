import { describe, expect, it } from "vitest";
import { wrapText } from "./postcard";

// One unit per character keeps the arithmetic readable.
const measure = (text: string) => text.length;

describe("postcard text wrapping", () => {
  it("keeps short text on one line", () => {
    expect(wrapText(measure, "Acme Robotics", 20, 2)).toEqual(["Acme Robotics"]);
  });

  it("breaks at words", () => {
    expect(wrapText(measure, "Find us at Hall A Stall B14", 12, 3)).toEqual(["Find us at", "Hall A Stall", "B14"]);
  });

  it("ends with an ellipsis when the text is cut", () => {
    const lines = wrapText(measure, "The International Robotics and Automation Company", 16, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith("…")).toBe(true);
    expect(lines.every((line) => line.length <= 16)).toBe(true);
  });

  it("puts a single long word on its own line rather than dropping it", () => {
    expect(wrapText(measure, "Supercalifragilistic", 8, 2)).toEqual(["Supercalifragilistic"]);
  });
});
