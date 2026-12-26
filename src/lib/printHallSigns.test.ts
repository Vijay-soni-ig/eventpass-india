import { describe, expect, it } from "vitest";
import type { HallPlace } from "@/components/floorplan/hallPlaces";
import type { HallScene } from "@/components/floorplan/three/planToScene";
import { buildSignsHtml, hallSigns } from "./printHallSigns";

const places: HallPlace[] = [
  { id: "gate", type: "entrance", label: "Main gate", name: "Main gate", spot: { element: 0 } },
  { id: "s2", type: "stall", label: "Acme (A-2)", name: "Acme (A-2)", number: "A-2", spot: { booth: 1 } },
];
const scene = { elements: [{ x: 9, z: 0 }], booths: [{ stallId: "s1", x: -10, z: 0 }, { stallId: "s2", x: 10, z: 0 }] } as unknown as HallScene;

describe("hall signs", () => {
  const signs = hallSigns(places, scene);

  it("gives a place that is not a stall the stall beside it, which outlives a new plan", () => {
    expect(signs[0]).toEqual({ link: { here: "gate", near: "s2" }, kind: "place", title: "Main gate" });
  });

  it("names a stall sign by its number, not by who has it today", () => {
    expect(signs[1]).toEqual({ link: { here: "s2" }, kind: "stall", title: "Stall A-2" });
  });

  it("puts each code with its own sign and escapes the organizer's text", () => {
    const html = buildSignsHtml("<b>Expo</b>", "Hall & A", signs, ["<svg>one</svg>", "<svg>two</svg>"]);
    expect(html).not.toContain("<b>Expo");
    expect(html).toContain("Hall &amp; A");
    expect(html).toMatch(/Main gate<\/h1>.*<svg>one<\/svg>/);
    expect(html).toMatch(/Stall A-2<\/h1>.*<svg>two<\/svg>/);
  });
});
