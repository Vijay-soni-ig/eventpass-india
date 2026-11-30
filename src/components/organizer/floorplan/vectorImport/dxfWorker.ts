import { parseDxf } from "./dxfParse";
import { VectorImportError, type ParsedVector } from "./types";

export type DxfWorkerReply = { ok: true; result: ParsedVector } | { ok: false; message: string };

// A dedicated worker keeps a large DXF from freezing the page while it is parsed.
const scope = self as unknown as { onmessage: ((e: MessageEvent<string>) => void) | null; postMessage(message: DxfWorkerReply): void };

scope.onmessage = (e) => {
  try {
    scope.postMessage({ ok: true, result: parseDxf(e.data) });
  } catch (error) {
    scope.postMessage({ ok: false, message: error instanceof VectorImportError ? error.message : "This file could not be read as a DXF." });
  }
};
