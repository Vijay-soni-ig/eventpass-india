import { parseSvg } from "./svgParse";
import type { DxfWorkerReply } from "./dxfWorker";
import { LIMITS, VectorImportError, type ParsedVector } from "./types";

const DXF_TIMEOUT_MS = 15_000;

export const IMPORT_ACCEPT = ".svg,.dxf,image/svg+xml";

function parseDxfInWorker(text: string): Promise<ParsedVector> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./dxfWorker.ts", import.meta.url), { type: "module" });
    const timer = setTimeout(() => {
      worker.terminate();
      reject(new VectorImportError("This DXF took too long to read. Try a smaller file or export only the stall layer."));
    }, DXF_TIMEOUT_MS);
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    worker.onmessage = (e: MessageEvent<DxfWorkerReply>) => {
      finish();
      const reply = e.data;
      if ("result" in reply) resolve(reply.result);
      else reject(new VectorImportError(reply.message));
    };
    worker.onerror = () => {
      finish();
      reject(new VectorImportError("This file could not be read as a DXF."));
    };
    worker.postMessage(text);
  });
}

/** Reads an SVG or DXF file into shapes and text. Throws VectorImportError with a user-safe message. */
export async function parseVectorFile(file: File): Promise<ParsedVector> {
  if (file.size > LIMITS.maxBytes) throw new VectorImportError("This file is too large to import (max 10MB).");
  const isSvg = /\.svg$/i.test(file.name) || file.type === "image/svg+xml";
  const isDxf = /\.dxf$/i.test(file.name);
  if (/\.dwg$/i.test(file.name)) {
    throw new VectorImportError("DWG files are not supported. In your CAD program, export the plan as DXF (or SVG) and import that.");
  }
  if (!isSvg && !isDxf) throw new VectorImportError("Choose an SVG or DXF file.");
  const text = await file.text();
  return isSvg ? parseSvg(text) : parseDxfInWorker(text);
}
