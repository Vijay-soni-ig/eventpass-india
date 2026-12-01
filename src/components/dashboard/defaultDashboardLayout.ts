export const DASHBOARD_GRID_COLUMNS = 12;

interface SizedWidget {
  id: string;
  width: number;
  height: number;
}

export interface PlacedWidget {
  widgetType: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Packs widgets left to right and wraps to a new row before a widget would cross the
 * 12-column grid. A fixed column stride broke when a wide widget landed on the last stride
 * slot (x = 9, width = 4), which the server rejects, so a new organizer's default dashboard
 * could never be created.
 */
export function packDefaultDashboardWidgets(widgets: SizedWidget[]): PlacedWidget[] {
  const placed: PlacedWidget[] = [];
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const widget of widgets) {
    const width = Math.min(widget.width, DASHBOARD_GRID_COLUMNS);
    if (x + width > DASHBOARD_GRID_COLUMNS) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    placed.push({ widgetType: widget.id, x, y, width, height: widget.height });
    x += width;
    rowHeight = Math.max(rowHeight, widget.height);
  }
  return placed;
}
