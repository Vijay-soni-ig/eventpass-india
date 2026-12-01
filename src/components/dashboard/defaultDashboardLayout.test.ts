import { describe, expect, it } from "vitest";
import { DASHBOARD_GRID_COLUMNS, packDefaultDashboardWidgets } from "./defaultDashboardLayout";

describe("packDefaultDashboardWidgets", () => {
  it("never places a widget past the 12-column grid for the default organizer widget set", () => {
    const placed = packDefaultDashboardWidgets([
      { id: "A", width: 3, height: 2 },
      { id: "B", width: 3, height: 2 },
      { id: "C", width: 3, height: 2 },
      { id: "D", width: 4, height: 3 },
      { id: "E", width: 4, height: 3 },
    ]);
    for (const widget of placed) expect(widget.x + widget.width).toBeLessThanOrEqual(DASHBOARD_GRID_COLUMNS);
    expect(placed[3]).toMatchObject({ x: 0, y: 2 });
    expect(placed[4]).toMatchObject({ x: 4, y: 2 });
  });

  it("does not overlap widgets", () => {
    const placed = packDefaultDashboardWidgets([
      { id: "A", width: 6, height: 4 },
      { id: "B", width: 6, height: 4 },
      { id: "C", width: 6, height: 4 },
    ]);
    expect(placed.map((w) => [w.x, w.y])).toEqual([[0, 0], [6, 0], [0, 4]]);
  });
});
