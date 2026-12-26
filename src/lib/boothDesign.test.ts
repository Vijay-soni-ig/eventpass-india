import { describe, expect, it } from "vitest";
import { boothWords, colourName, describeDesign, drawnDesign, sameDesign, stallsLabel, type BoothDesignForm } from "./boothDesign";
import { toHex } from "@/components/floorplan/three/themeColours";

const hex = (r: number, g: number, b: number) => toHex([r, g, b]);
const form: BoothDesignForm = {
  wallColor: hex(1, 1, 1), counter: "front", counterColor: hex(0.1, 0.2, 0.7), screen: true, screenColor: hex(0, 0, 0), screenText: " Free demo ", banner: "left", bannerColor: hex(0.8, 0.1, 0.1), bannerText: "",
};

describe("booth design", () => {
  it("draws only what the stall has", () => {
    expect(drawnDesign({ ...form, counter: "none", screen: false, banner: "none" })).toEqual({ wallColor: form.wallColor });
    expect(drawnDesign(form).screen?.text).toBe("Free demo");
    expect(drawnDesign(form).banner?.text).toBeNull();
  });

  it("does not call a design changed when only something it does not show changed", () => {
    expect(sameDesign(form, { ...form, screenText: "Free demo" })).toBe(true);
    expect(sameDesign({ ...form, banner: "none" }, { ...form, banner: "none", bannerColor: hex(0, 1, 0) })).toBe(true);
    expect(sameDesign(form, { ...form, banner: "right" })).toBe(false);
  });

  it("names the stalls of a booking in stall order", () => {
    expect(stallsLabel([{ code: "A10" }, { code: null }, { code: "A2" }])).toBe("Stalls A2, A10");
    expect(stallsLabel([{ code: "B1" }])).toBe("Stall B1");
    expect(stallsLabel([{ code: null }])).toBe("");
  });

  it("names colours in plain words", () => {
    expect(colourName(hex(1, 1, 1))).toBe("white");
    expect(colourName(hex(0, 0, 0))).toBe("black");
    expect(colourName(hex(0.5, 0.5, 0.5))).toBe("grey");
    expect(colourName(hex(0.9, 0.1, 0.1))).toBe("red");
    expect(colourName(hex(0.9, 0.1, 0.2))).toBe("red");
    expect(colourName(hex(0, 0, 0.4))).toBe("dark blue");
    expect(colourName(hex(0.7, 0.95, 0.7))).toBe("light green");
  });

  it("says in words what the picture shows", () => {
    expect(describeDesign(drawnDesign(form), { hasWalls: true, counterFits: true, name: "Zenith" })).toEqual([
      "Walls: white.",
      "Counter: blue, at the front.",
      "Screen: black, with the words “Free demo”.",
      "Banner: red, on the left, with the name Zenith.",
    ]);
    expect(describeDesign(drawnDesign({ ...form, screen: false, banner: "none" }), { hasWalls: false, counterFits: false, name: "Zenith" })).toEqual([
      "No walls: this stall is open on every side.", "No counter.", "No screen.", "No banner.",
    ]);
  });

  it("gives the words to people who do not open the 3D hall, each once", () => {
    expect(boothWords(undefined)).toEqual([]);
    expect(boothWords({ wallColor: form.wallColor, screen: { color: form.screenColor, text: "Sale" }, banner: { at: "left", color: form.bannerColor, text: "Sale" } })).toEqual(["Sale"]);
  });
});
