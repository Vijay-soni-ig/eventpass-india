import { useEffect, useState } from "react";
import { analyseHall, type HallAnalysis, type InsightsInput, type InsightsReply } from "./hallAnalysis";

/**
 * The hall's walk analysis (passing traffic, walking distances, neighbours), worked out off the page in a worker so a
 * big hall does not freeze it. One worker serves every request; each result is kept per plan, so opening another
 * stall in the same hall is instant. Where workers are not available (or the worker fails), it is worked out here.
 */

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
const pending = new Map<number, { resolve: (analysis: HallAnalysis) => void; reject: () => void }>();
const results = new WeakMap<object, Promise<HallAnalysis>>();

function computeHere(input: InsightsInput): Promise<HallAnalysis> {
  return new Promise((resolve, reject) => {
    // After the current task, like the worker's answer, so callers always see a loading moment first.
    setTimeout(() => {
      try {
        resolve(analyseHall(input));
      } catch (error) {
        reject(error);
      }
    }, 0);
  });
}

function failAll() {
  workerBroken = true;
  worker?.terminate();
  worker = null;
  for (const { reject } of pending.values()) reject();
  pending.clear();
}

function workerFor(): Worker | null {
  if (workerBroken || typeof Worker === "undefined") return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./insightsWorker.ts", import.meta.url), { type: "module" });
  } catch {
    workerBroken = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<InsightsReply>) => {
    const reply = e.data;
    const waiting = pending.get(reply.id);
    if (!waiting) return;
    pending.delete(reply.id);
    if (reply.ok) waiting.resolve(reply.analysis);
    else waiting.reject();
  };
  worker.onerror = failAll;
  return worker;
}

function computeInWorker(input: InsightsInput): Promise<HallAnalysis> {
  const w = workerFor();
  if (!w) return computeHere(input);
  const id = nextId++;
  return new Promise<HallAnalysis>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, ...input });
  }).catch(() => computeHere(input));
}

/** The walk analysis, kept per `key` (the plan, or the scene itself) for as long as the key lives. */
export function hallAnalysisFor(key: object, input: InsightsInput): Promise<HallAnalysis> {
  let result = results.get(key);
  if (!result) {
    result = computeInWorker(input);
    results.set(key, result);
    // A failed analysis is not kept, so the next request tries again.
    result.catch(() => results.delete(key));
  }
  return result;
}

/**
 * The walk analysis once it is ready: `analysis` is null until then, and while `key` is null; `failed` when it could
 * not be worked out at all. `input` is read when `key` changes (the plan or scene is the key, so they change together).
 */
export function useHallAnalysis(key: object | null, input: () => InsightsInput): { analysis: HallAnalysis | null; failed: boolean } {
  const [state, setState] = useState<{ key: object; analysis: HallAnalysis | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    hallAnalysisFor(key, input()).then(
      (analysis) => live && setState({ key, analysis }),
      () => live && setState({ key, analysis: null })
    );
    return () => {
      live = false;
    };
    // `input` belongs to `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const settled = !!key && state?.key === key;
  return { analysis: settled ? state.analysis : null, failed: settled && !state.analysis };
}
