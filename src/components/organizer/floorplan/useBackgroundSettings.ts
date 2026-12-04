import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { toast } from "sonner";
import {
  DEFAULT_BACKGROUND_BRIGHTNESS,
  DEFAULT_BACKGROUND_FIT,
  DEFAULT_BACKGROUND_OPACITY,
  type BackgroundFit,
} from "@/components/floorplan/FloorPlanBackground";
import { useUpdateFloorPlan, type FloorPlan } from "@/hooks/organizer/useFloorPlanLayout";

const SAVE_DEBOUNCE_MS = 500;

export interface BackgroundValues {
  opacity: number;
  brightness: number;
  fit: BackgroundFit;
}

export const FIT_OPTIONS: Array<{ value: BackgroundFit; label: string; hint: string }> = [
  { value: "contain", label: "Fit", hint: "Whole image visible, keeps its proportions" },
  { value: "cover", label: "Fill", hint: "Fills the canvas, edges may be cropped" },
  { value: "stretch", label: "Stretch", hint: "Stretches to the canvas size" },
];

function valuesOf(plan: FloorPlan): BackgroundValues {
  return {
    opacity: plan.backgroundOpacity ?? DEFAULT_BACKGROUND_OPACITY,
    brightness: plan.backgroundBrightness ?? DEFAULT_BACKGROUND_BRIGHTNESS,
    fit: plan.backgroundFit ?? DEFAULT_BACKGROUND_FIT,
  };
}

/**
 * Everything the editor needs to manage a plan's background: the live (unsaved)
 * display values so sliders preview instantly, a debounced save, and removal.
 * Replacing the image is done by the page (it owns upload and PDF conversion).
 */
export function useBackgroundSettings({
  exhibitionId,
  plan,
  editable,
  versionRef,
}: {
  exhibitionId: string;
  plan: FloorPlan;
  editable: boolean;
  versionRef: MutableRefObject<number>;
}) {
  const updatePlan = useUpdateFloorPlan(exhibitionId, plan.id);
  const saved = useMemo(() => valuesOf(plan), [plan.backgroundOpacity, plan.backgroundBrightness, plan.backgroundFit]); // eslint-disable-line react-hooks/exhaustive-deps
  const [values, setValues] = useState<BackgroundValues>(saved);
  // Hiding is a view-only convenience for lining stalls up; it is never saved or published.
  const [visible, setVisible] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Partial<BackgroundValues> | null>(null);

  // Follow the server when the plan reloads and nothing is waiting to be saved.
  useEffect(() => {
    if (!pending.current) setValues(saved);
  }, [saved]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function send(patch: Partial<BackgroundValues> & { backgroundUrl?: null }) {
    const body: Record<string, unknown> = { expectedVersion: versionRef.current };
    if (patch.opacity !== undefined) body.backgroundOpacity = patch.opacity;
    if (patch.brightness !== undefined) body.backgroundBrightness = patch.brightness;
    if (patch.fit !== undefined) body.backgroundFit = patch.fit;
    if (patch.backgroundUrl === null) body.backgroundUrl = null;
    try {
      const result = await updatePlan.mutateAsync(body as never);
      if (typeof result?.version === "number") versionRef.current = result.version;
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the background settings");
      return false;
    }
  }

  function flush() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const patch = pending.current;
    pending.current = null;
    if (patch) void send(patch);
  }

  function change(patch: Partial<BackgroundValues>) {
    if (!editable) return;
    setValues((current) => ({ ...current, ...patch }));
    pending.current = { ...pending.current, ...patch };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DEBOUNCE_MS);
  }

  function reset() {
    const defaults: BackgroundValues = {
      opacity: DEFAULT_BACKGROUND_OPACITY,
      brightness: DEFAULT_BACKGROUND_BRIGHTNESS,
      fit: DEFAULT_BACKGROUND_FIT,
    };
    change(defaults);
    flush();
  }

  async function remove() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
    const ok = await send({ backgroundUrl: null });
    if (ok) toast.success("Background removed");
  }

  return { values, visible, setVisible, change, reset, remove, flush, removing: updatePlan.isPending };
}

