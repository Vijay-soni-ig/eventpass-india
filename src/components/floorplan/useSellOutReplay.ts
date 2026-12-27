import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PublicFloorPlan } from "@/hooks/usePublicExhibitions";
import { formatShortDate } from "@/lib/dateFormat";
import { buildSellOut, REPLAY_MS, REPLAY_STEPS, takenBy, timeAtStep } from "./sellOut";
import { canRecordVideo, downloadBlob, videoExtension, startRecording, type Recording } from "./recordReplay";

/** The finished hall stays on screen (and in the video) this long before the replay ends. */
const HOLD_MS = 2_000;

type Capture = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
type Phase = "idle" | "waiting" | "playing";

/**
 * Plays the hall's sell-out in the 3D view, optionally recording it. The caller switches to 3D on `play`; the clock
 * starts once the 3D view is up, and the replay stops if the view closes.
 */
export function useSellOutReplay(floorPlan: PublicFloorPlan, takenAt: ReadonlyMap<string, string | null> | undefined, title: string) {
  const sellOut = useMemo(() => (takenAt ? buildSellOut(floorPlan.objects.map((o) => o.stallId), takenAt) : null), [floorPlan, takenAt]);
  const [phase, setPhase] = useState<Phase>("idle");
  const [step, setStep] = useState(0);
  const [record, setRecord] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captureReady, setCaptureReady] = useState(false);
  const captureRef = useRef<Capture | null>(null);
  const recordingRef = useRef<Recording | null>(null);
  const startRef = useRef(0);

  const total = floorPlan.objects.length;
  const final = step >= REPLAY_STEPS;
  const taken = useMemo(() => {
    if (!sellOut || phase === "idle") return null;
    if (phase === "waiting") return new Set<string>();
    return takenBy(sellOut, timeAtStep(sellOut, step), final);
  }, [sellOut, phase, step, final]);
  const caption = sellOut && taken
    ? `${taken.size} of ${total} stalls taken · ${formatShortDate(timeAtStep(sellOut, Math.min(step, REPLAY_STEPS)))}`
    : null;
  const captionRef = useRef({ title, line: "" });
  captionRef.current = { title, line: caption ?? "" };

  const stop = useCallback(() => {
    recordingRef.current?.cancel();
    recordingRef.current = null;
    setPhase("idle");
  }, []);

  const play = useCallback((withVideo: boolean) => {
    setError(null);
    setRecord(withVideo);
    setStep(0);
    setPhase("waiting");
  }, []);

  // The 3D view hands over (or takes back) its picture; closing it mid-replay ends the replay.
  const onCapture = useCallback(
    (capture: Capture | null) => {
      captureRef.current = capture;
      setCaptureReady(!!capture);
      if (!capture) stop();
    },
    [stop]
  );

  useEffect(() => {
    if (phase !== "waiting" || !captureReady) return;
    if (record && captureRef.current) {
      try {
        const capture = captureRef.current;
        recordingRef.current = startRecording((ctx, w, h) => capture(ctx, w, h), () => captionRef.current);
      } catch (err) {
        setError(err instanceof Error ? err.message : "The video could not be recorded.");
      }
    }
    startRef.current = performance.now();
    setPhase("playing");
  }, [phase, captureReady, record]);

  useEffect(() => {
    if (phase !== "playing") return;
    let frame = 0;
    const tick = () => {
      const elapsed = performance.now() - startRef.current;
      setStep(Math.min(REPLAY_STEPS, Math.floor((elapsed / REPLAY_MS) * REPLAY_STEPS)));
      if (elapsed < REPLAY_MS + HOLD_MS) {
        frame = requestAnimationFrame(tick);
        return;
      }
      const recording = recordingRef.current;
      recordingRef.current = null;
      setPhase("idle");
      if (recording) {
        recording
          .stop()
          .then((blob) => downloadBlob(blob, `${title.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "hall"}-sell-out.${videoExtension(blob)}`))
          .catch(() => setError("The video could not be saved."));
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [phase, title]);

  useEffect(() => () => recordingRef.current?.cancel(), []);

  const [videoSupported] = useState(canRecordVideo);
  return {
    /** Null when this plan has fewer than two timed bookings. */
    available: sellOut !== null,
    playing: phase !== "idle",
    recording: phase !== "idle" && record,
    videoSupported,
    caption,
    error,
    play,
    stop,
    /** For HallView3D's `replay` while playing. */
    replay: phase !== "idle" && taken ? { taken, onCapture } : null,
  };
}
