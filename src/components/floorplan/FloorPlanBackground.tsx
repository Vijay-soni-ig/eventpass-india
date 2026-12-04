export type BackgroundFit = "contain" | "cover" | "stretch";

export interface BackgroundSettings {
  /** Image URL, already resolved to something the browser can load. */
  url: string | null | undefined;
  /** 5-100 (%). */
  opacity?: number | null;
  /** 40-160 (%), 100 = unchanged. Below 100 darkens, above 100 lightens. */
  brightness?: number | null;
  fit?: BackgroundFit | null;
}

export const DEFAULT_BACKGROUND_OPACITY = 100;
export const DEFAULT_BACKGROUND_BRIGHTNESS = 100;
export const DEFAULT_BACKGROUND_FIT: BackgroundFit = "contain";

const FIT_SIZE: Record<BackgroundFit, string> = {
  contain: "contain",
  cover: "cover",
  stretch: "100% 100%",
};

/**
 * The venue image behind a plan. It is its own layer (not the canvas background) so
 * its opacity and brightness never touch the stalls drawn above it, and it sits
 * below every stall and plan element.
 */
export function FloorPlanBackground({ url, opacity, brightness, fit }: BackgroundSettings) {
  if (!url) return null;
  const o = clamp(opacity ?? DEFAULT_BACKGROUND_OPACITY, 5, 100);
  const b = clamp(brightness ?? DEFAULT_BACKGROUND_BRIGHTNESS, 40, 160);
  return (
    <div
      aria-hidden
      data-testid="floor-plan-background"
      className="absolute inset-0 pointer-events-none"
      style={{
        zIndex: -100001,
        backgroundImage: `url(${url})`,
        backgroundSize: FIT_SIZE[fit ?? DEFAULT_BACKGROUND_FIT] ?? FIT_SIZE.contain,
        backgroundRepeat: "no-repeat",
        backgroundPosition: "center",
        opacity: o / 100,
        filter: b === 100 ? undefined : `brightness(${b / 100})`,
      }}
    />
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}
