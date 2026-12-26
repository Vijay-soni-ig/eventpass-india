import { describe, expect, it } from "vitest";
import { fitSize, wrapText } from "./postcard";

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

  it("cuts a single word that is wider than the line, so it never runs into what is beside it", () => {
    expect(wrapText(measure, "Supercalifragilistic", 8, 2)).toEqual(["Superca…"]);
    expect(wrapText(measure, "The Supercalifragilistic Co", 8, 3)).toEqual(["The", "Superca…", "Co"]);
  });
});

describe("postcard name size", () => {
  const atSize = (word: string, size: number) => word.length * size;

  it("keeps the full size when every word fits", () => {
    expect(fitSize(atSize, "Acme Robotics", 480, 60, 40)).toBe(60);
  });

  it("shrinks until the longest word fits, but not below the smallest size", () => {
    expect(fitSize(atSize, "Acme Electronics", 480, 60, 40)).toBe(42);
    expect(fitSize(atSize, "Supercalifragilistic", 480, 60, 40)).toBe(40);
  });
});
