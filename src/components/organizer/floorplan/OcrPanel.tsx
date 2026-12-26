import { useEffect, useRef, useState } from "react";
import { ScanText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { loadRasterImage } from "./vectorImport/imageLoad";
import { readStallLabels, type ReadLabelsResult } from "./vectorImport/ocr/readStallLabels";
import type { OcrEngine } from "./vectorImport/ocr/ocrEngine";
import type { ShapeEntity, TextEntity } from "./vectorImport/types";

type Phase = "idle" | "starting" | "reading" | "done" | "error";

interface OcrPanelProps {
  /** The plan image the stalls were detected in. */
  imageFile: File;
  shapes: ShapeEntity[];
  disabled?: boolean;
  /** Start reading as soon as the panel appears, instead of waiting for the button. */
  autoStart?: boolean;
  /** Told when reading starts and ends (also when the panel goes away mid-read). */
  onBusyChange?: (busy: boolean) => void;
  /** Called with the numbers that were read; replaces any earlier read. */
  onLabels: (labels: TextEntity[], notStalls: TextEntity[]) => void;
}

/**
 * Reads the printed stall numbers of an image plan. The reader (Tesseract, as WebAssembly) is loaded only
 * when it is needed (a plan image is imported, or the organizer asks), runs on their device and never uploads the image.
 */
export function OcrPanel({ imageFile, shapes, disabled, autoStart = false, onBusyChange, onLabels }: OcrPanelProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [result, setResult] = useState<ReadLabelsResult | null>(null);
  const [error, setError] = useState("");
  const abort = useRef<AbortController | null>(null);

  // The reader starts by itself at most once per file; leaving the dialog or choosing another file stops it and frees it.
  useEffect(() => {
    if (autoStart && shapes.length > 0) void run();
    return () => abort.current?.abort();
    // Only when the panel appears: it is mounted anew for every file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run() {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setPhase("starting");
    setError("");
    setResult(null);
    setStatus("Loading the text reader...");
    setProgress({ done: 0, total: shapes.length });
    let engine: OcrEngine | null = null;
    try {
      // Imported here so the reader's code is not part of the page until it is asked for.
      const { createOcrEngine } = await import("./vectorImport/ocr/ocrEngine");
      engine = await createOcrEngine((message) => {
        if (!controller.signal.aborted) setStatus(message);
      });
      if (controller.signal.aborted) return;
      const image = await loadRasterImage(imageFile);
      if (controller.signal.aborted) return;
      setPhase("reading");
      setStatus("Reading the stall numbers...");
      const read = await readStallLabels(image, shapes, {
        recognize: engine.recognize,
        concurrency: engine.concurrency,
        signal: controller.signal,
        onProgress: (done, total) => setProgress({ done, total }),
      });
      if (controller.signal.aborted) return;
      setResult(read);
      onLabels(read.labels, read.notStalls);
      setPhase("done");
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
      const detail = err instanceof Error && err.message ? ` (${err.message})` : "";
      setError(`The text reader could not finish${detail}. You can type the numbers yourself or keep the automatic numbering.`);
      setPhase("error");
    } finally {
      await engine?.terminate();
    }
  }

  function cancel() {
    abort.current?.abort();
    setPhase("idle");
  }

  const busy = phase === "starting" || phase === "reading";
  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);
  const percent = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const withWriting = result ? result.total - result.blank : 0;

  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Stall numbers</p>
          <p className="text-xs text-muted-foreground">
            {phase === "done" && result
              ? withWriting === 0
                ? "No stall numbers were found in the picture, so the stalls were numbered automatically."
                : `Read ${result.labels.length} of ${withWriting} stall${withWriting === 1 ? "" : "s"} that have writing in them.${
                  result.unreadable > 0 ? ` ${result.unreadable} could not be read and were numbered automatically; check them below.` : ""
                }${result.blank > 0 ? ` ${result.blank} look empty and were numbered automatically.` : ""}`
              : "Read the numbers printed on the plan instead of numbering stalls automatically. It runs on your device; the image is not uploaded."}
          </p>
        </div>
        {busy ? (
          <Button type="button" variant="outline" size="sm" onClick={cancel}>
            Cancel
          </Button>
        ) : (
          <Button type="button" variant={phase === "done" ? "outline" : "secondary"} size="sm" onClick={() => void run()} disabled={disabled || shapes.length === 0}>
            <ScanText className="w-4 h-4 mr-1" />
            {phase === "done" ? "Read again" : "Read stall numbers"}
          </Button>
        )}
      </div>
      {busy && (
        <div className="space-y-1" role="status">
          <Progress value={phase === "reading" ? percent : undefined} aria-label="Reading stall numbers" />
          <p className="text-xs text-muted-foreground">
            {status}
            {phase === "reading" ? ` ${progress.done} of ${progress.total}` : " The first time downloads a few MB."}
          </p>
        </div>
      )}
      {phase === "error" && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
