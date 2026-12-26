import { describe, expect, it } from "vitest";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import { filterOptions } from "@/lib/searchOptions";
import { hallSearchOptions } from "./hallMapSearch";

const plan = (hall: string, stalls: Array<[id: string, code: string | null, name?: string, products?: string]>) =>
  ({
    id: `plan-${hall}`,
    name: `${hall} plan`,
    hall: { id: hall, name: hall },
    objects: stalls.map(([id, code, name, products]) => ({ id: `o-${id}`, stallId: id, stall: { id, code, ...(name ? { exhibitor: { name, logoUrl: null, products: products ?? null } } : {}) } })),
  }) as unknown as PublicFloorPlan;

const found = (plans: PublicFloorPlan[], query: string) => filterOptions(hallSearchOptions(plans), query).options.map((o) => o.value);

describe("hallSearchOptions", () => {
  it("lists only stalls with an exhibitor, in company order", () => {
    const options = hallSearchOptions([plan("Hall A", [["1", "A-1", "Zenith"], ["2", "A-2"], ["3", "A-3", "acme"]])]);
    expect(options.map((o) => o.label)).toEqual(["acme", "Zenith"]);
  });

  it("names the hall only when there is more than one", () => {
    const a = plan("Hall A", [["1", "A-1", "Acme"]]);
    expect(hallSearchOptions([a])[0].hint).toBe("A-1");
    expect(hallSearchOptions([a, plan("Hall B", [["2", null, "Beta"]])]).map((o) => o.hint)).toEqual(["A-1 · Hall A", "Hall B"]);
  });

  it("keeps every stall of a company, in stall number order", () => {
    expect(hallSearchOptions([plan("Hall A", [["10", "A-10", "Acme"], ["2", "A-2", "Acme"]])]).map((o) => o.value)).toEqual(["2", "10"]);
  });

  it("is found by company or by stall number, with or without the dash, across halls", () => {
    const plans = [plan("Hall A", [["1", "A-12", "Acme Foods"]]), plan("Hall B", [["2", "B-7", "Zürich Tools"]])];
    expect(found(plans, "foods")).toEqual(["1"]);
    expect(found(plans, "zurich")).toEqual(["2"]);
    expect(found(plans, "a-12")).toEqual(["1"]);
    expect(found(plans, "B7")).toEqual(["2"]);
    expect(found(plans, "nobody")).toEqual([]);
  });

  it("is found by what the company exhibits", () => {
    const plans = [plan("Hall A", [["1", "A-1", "Acme", "LED lighting, Solar panels"], ["2", "A-2", "Beta", "Furniture"], ["3", "A-3", "Gamma"]])];
    expect(found(plans, "solar")).toEqual(["1"]);
    expect(found(plans, "furniture")).toEqual(["2"]);
  });

  it("puts a company of that name before companies that exhibit it", () => {
    const plans = [plan("Hall A", [["1", "A-1", "Acme", "Robotics, Sensors"], ["2", "A-2", "Zenith Robotics", "Conveyor belts"]])];
    expect(found(plans, "robotics")).toEqual(["2", "1"]);
  });
});
