import { analyseHall, type InsightsReply, type InsightsRequest } from "./hallAnalysis";

// The hall's walk analysis takes a noticeable moment on a big plan; worked out here, the page keeps responding.
const scope = self as unknown as { onmessage: ((e: MessageEvent<InsightsRequest>) => void) | null; postMessage(message: InsightsReply, transfer?: Transferable[]): void };

scope.onmessage = (e) => {
  const { id } = e.data;
  try {
    const analysis = analyseHall(e.data);
    const { grid } = analysis.insights;
    // The grid's arrays are handed over rather than copied.
    scope.postMessage({ id, ok: true, analysis }, [grid.blocked.buffer, grid.boothAt.buffer]);
  } catch {
    scope.postMessage({ id, ok: false });
  }
};
