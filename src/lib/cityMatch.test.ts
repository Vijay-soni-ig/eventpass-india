import { describe, expect, it } from "vitest";
import { findCatalogCity, mergeCityTiles, type CatalogCity } from "./cityMatch";

const c = (id: string, name: string, aliases: string[] = [], imageUrl: string | null = null): CatalogCity => ({
  id, name, slug: name.toLowerCase(), aliases, imageUrl, imageSmallUrl: imageUrl, imageAlt: null, imageCredit: null, featured: false,
});
const catalog = [c("1", "Mumbai", ["bombay"], "/m.webp"), c("2", "Bengaluru", ["bangalore"], "/b.webp"), c("3", "Pune")];

describe("findCatalogCity", () => {
  it("matches name, slug and alias case-insensitively", () => {
    expect(findCatalogCity(catalog, " BENGALURU ")?.id).toBe("2");
    expect(findCatalogCity(catalog, "Bangalore")?.id).toBe("2");
    expect(findCatalogCity(catalog, "bombay")?.id).toBe("1");
  });
  it("returns null for unknown or empty values", () => {
    expect(findCatalogCity(catalog, "Atlantis")).toBeNull();
    expect(findCatalogCity(catalog, null)).toBeNull();
  });
});

describe("mergeCityTiles", () => {
  it("merges spellings of the same city and sums counts", () => {
    const tiles = mergeCityTiles([{ value: "Bangalore", label: "Bangalore", count: 2 }, { value: "Bengaluru", label: "Bengaluru", count: 3 }], catalog);
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toMatchObject({ label: "Bengaluru", count: 5 });
  });
  it("orders catalogue cities first, then unknown cities by count", () => {
    const tiles = mergeCityTiles([
      { value: "Atlantis", label: "Atlantis", count: 9 },
      { value: "Pune", label: "Pune", count: 1 },
      { value: "Mumbai", label: "Mumbai", count: 1 },
    ], catalog);
    expect(tiles.map((t) => t.label)).toEqual(["Mumbai", "Pune", "Atlantis"]);
    expect(tiles[2].catalog).toBeNull();
  });
});
