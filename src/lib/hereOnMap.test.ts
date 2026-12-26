import { describe, expect, it } from "vitest";
import { readHere, writeHere } from "./hereOnMap";

describe("where the visitor is", () => {
  it("is remembered per exhibition and forgotten when cleared", () => {
    writeHere("ex1", "s1");
    expect(readHere("ex1")).toBe("s1");
    expect(readHere("ex2")).toBe("");
    writeHere("ex1", "");
    expect(readHere("ex1")).toBe("");
  });
});
