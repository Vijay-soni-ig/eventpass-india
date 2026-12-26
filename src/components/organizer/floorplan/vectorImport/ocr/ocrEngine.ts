import type { OcrRead } from "./normalize";
import { toBmp } from "./bmp";
import type { OcrBitmap } from "./prepare";

/** What the recogniser is allowed to output: the characters stall numbers are made of. */
const WHITELIST = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-/.";

export interface OcrEngine {
  /** Parallel recognisers; the caller can keep this many reads in flight. */
  concurrency: number;
  recognize(bitmap: OcrBitmap): Promise<OcrRead>;
  terminate(): Promise<void>;
}

/** WebAssembly SIMD support, using the same tiny probe module the common feature-detection libraries use. */
function supportsWasmSimd(): boolean {
  try {
    return (
      typeof WebAssembly === "object" &&
      WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]))
    );
  } catch {
    return false;
  }
}

/** The page's own URL space; the recogniser's blob worker cannot resolve relative paths. */
const absolute = (url: string) => new URL(url, window.location.href).href;

/** Longest one crop may take. A real read takes well under a second; past this the recogniser has died without saying so. */
const READ_TIMEOUT_MS = 20_000;

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("terminated: the text reader stopped responding")), READ_TIMEOUT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/**
 * Starts the in-browser text recogniser (Tesseract compiled to WebAssembly). Everything it needs ships with the app
 * and loads on demand from the same origin, so the plan image never leaves the device and the main bundle is not
 * affected. The first start downloads a few MB; the language data is cached by the browser afterwards.
 */
export async function createOcrEngine(onStatus?: (message: string) => void): Promise<OcrEngine> {
  onStatus?.("Loading the text reader...");
  const useSimd = supportsWasmSimd();
  const [tesseract, workerModule, coreModule, langModule] = await Promise.all([
    import("tesseract.js"),
    import("tesseract.js/dist/worker.min.js?url"),
    useSimd ? import("tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url") : import("tesseract.js-core/tesseract-core-lstm.wasm.js?url"),
    import("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url"),
  ]);
  const workerPath = absolute(workerModule.default);
  const corePath = absolute(coreModule.default);
  const langUrl = absolute(langModule.default);
  const langPath = langUrl.replace(/[?#].*$/, "").replace(/\/[^/]*$/, "");

  const count = Math.min(3, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
  const workers: Awaited<ReturnType<typeof tesseract.createWorker>>[] = [];
  try {
    for (let i = 0; i < count; i += 1) {
      const worker = await tesseract.createWorker("eng", tesseract.OEM.LSTM_ONLY, {
        workerPath,
        corePath,
        langPath,
        gzip: true,
        workerBlobURL: true,
        logger: (m) => {
          if (i === 0 && m.status && m.status !== "recognizing text") onStatus?.(`Preparing the text reader: ${m.status}`);
        },
      });
      await worker.setParameters({
        tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE,
        tessedit_char_whitelist: WHITELIST,
        preserve_interword_spaces: "0",
        user_defined_dpi: "300",
      });
      workers.push(worker);
    }
  } catch (error) {
    // One recogniser is enough to read everything, only slower; give up only when none could start.
    if (workers.length === 0) throw error;
  }

  // Idle workers; a read waits here until one is free.
  const idle = [...workers];
  const waiting: Array<(worker: (typeof workers)[number]) => void> = [];
  const acquire = () =>
    new Promise<(typeof workers)[number]>((resolve) => {
      const worker = idle.pop();
      if (worker) resolve(worker);
      else waiting.push(resolve);
    });
  const release = (worker: (typeof workers)[number]) => {
    const handOver = waiting.shift();
    if (handOver) handOver(worker);
    else idle.push(worker);
  };

  return {
    concurrency: workers.length,
    async recognize(bitmap) {
      const worker = await acquire();
      try {
        const { data } = await withTimeout(worker.recognize(new Blob([toBmp(bitmap)], { type: "image/bmp" })));
        return { text: data.text ?? "", confidence: typeof data.confidence === "number" ? data.confidence : 0 };
      } finally {
        release(worker);
      }
    },
    async terminate() {
      await Promise.allSettled(workers.map((w) => w.terminate()));
    },
  };
}
