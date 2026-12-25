import { useEffect, useMemo, useState } from "react";
import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { distinctZones, priceRange, stallMatchesFilters, stallTone, UNBOOKABLE_TONE, type MapView, type StallTone } from "@/components/floorplan/floorPlanView";
import { elementMeta, elementText } from "@/components/floorplan/floorPlanElements";
import HallScene, { type BoothLook, type ElementLook } from "./HallScene";
import { planToScene } from "./planToScene";
import { createThemeReader, mix, parseHex, type ThemeReader } from "./themeColours";
import { computeHallInsights, viewpointFor, walkFromEntrance } from "@/components/floorplan/walk/stallInsights";

/** "See it with my brand": the exhibitor's own name, logo and colours on one stall. `token` replays the view. */
export interface BrandPreview {
  stallId: string;
  name: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
  token: number;
}

/** Extra marking a caller can put on a stall: your own, held for you, on your waitlist. */
export type StallEmphasis = "mine" | "held" | "queued" | null;

export interface HallView3DProps {
  floorPlan: PublicFloorPlan;
  /** Colouring and filters, exactly as on the 2D map. */
  view: MapView;
  disabledStallIds?: Set<string>;
  selectedStallId: string | null;
  /** Called with a stall the caller said can be opened. */
  onSelectStall: (stall: PublicStallSummary) => void;
  canSelect: (stall: PublicStallSummary) => boolean;
  emphasis?: (stall: PublicStallSummary) => StallEmphasis;
  resetToken: number;
  /** A canvas point to fly to (same units as the 2D map's focus). */
  focus: { x: number; y: number; token: number } | null;
  /** Dress one stall in the exhibitor's brand, draw the walk to it from the entrance and look at it from there. */
  preview?: BrandPreview | null;
}

/** How far out from the stall's open front the "walk in" view hovers. */
const APPROACH_METRES = 8;

const EMPHASIS_TOKEN: Record<Exclude<StallEmphasis, null>, string> = { mine: "--primary", held: "--success", queued: "--warning" };

const prefersReducedMotion = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A new reader whenever the page switches theme (the dark class on <html>), so the hall repaints. */
function useThemeReader(): ThemeReader {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setVersion((v) => v + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    return () => observer.disconnect();
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reader = useMemo(() => createThemeReader(), [version]);
  useEffect(() => () => reader.dispose(), [reader]);
  return reader;
}

/**
 * The 3D hall: the same plan, colours, filters and stall details as the 2D map, with booths standing up.
 * Loaded on demand (three.js is a large download) and only offered where WebGL works.
 */
export function HallView3D({ floorPlan, view, disabledStallIds, selectedStallId, onSelectStall, canSelect, emphasis, resetToken, focus, preview = null }: HallView3DProps) {
  const theme = useThemeReader();
  const scene = useMemo(() => planToScene(floorPlan), [floorPlan]);
  const [animate] = useState(() => !prefersReducedMotion());

  const stalls = useMemo(() => floorPlan.objects.map((o) => o.stall), [floorPlan]);
  const range = useMemo(() => priceRange(stalls), [stalls]);
  const zones = useMemo(() => distinctZones(stalls), [stalls]);

  const booths: BoothLook[] = useMemo(() => {
    const card = theme.token("--card");
    const foreground = theme.token("--foreground");
    return floorPlan.objects.map((object) => {
      const stall = object.stall;
      const visible = stallMatchesFilters(stall, view, disabledStallIds);
      // A stall this exhibitor cannot pick is greyed like on the 2D picker.
      const tone: StallTone = disabledStallIds?.has(stall.id) && stall.status === "available" ? UNBOOKABLE_TONE : stallTone(stall, view, range, zones);
      const mark = emphasis?.(stall) ?? null;
      const selected = selectedStallId === stall.id;
      const lead = selected ? "--primary" : mark ? EMPHASIS_TOKEN[mark] : tone.token;
      // Lit 3D surfaces wash colours out, so floors carry a stronger share of the colour than the 2D tiles do.
      const floorAlpha = selected ? 0.75 : mark ? 0.6 : tone.muted ? Math.max(0.2, tone.alpha) : Math.min(0.85, Math.max(0.4, tone.alpha * 2.2));
      return {
        floor: theme.token(lead, floorAlpha),
        wall: theme.token(lead, selected ? 0.22 : tone.muted && !mark ? 0.04 : 0.1),
        raised: visible,
        selectable: visible && canSelect(stall),
        outline: selected ? theme.token("--primary") : mark ? theme.token(EMPHASIS_TOKEN[mark]) : null,
        label: object.labelVisible
          ? {
              title: stall.code ?? stall.stallType ?? "Stall",
              subtitle: stall.exhibitor?.name ?? null,
              logoUrl: stall.exhibitor?.logoUrl ?? null,
              background: card,
              foreground,
              accent: tone.muted && !mark && !selected ? null : theme.token(lead),
              aspect: 8,
            }
          : null,
      };
    });
  }, [theme, floorPlan, view, range, zones, disabledStallIds, emphasis, selectedStallId, canSelect]);

  const previewIndex = preview ? floorPlan.objects.findIndex((o) => o.stallId === preview.stallId) : -1;
  const brandTint = useMemo(() => parseHex(preview?.primaryColor) ?? theme.token("--primary"), [preview?.primaryColor, theme]);
  const shownBooths: BoothLook[] = useMemo(() => {
    if (!preview || previewIndex < 0) return booths;
    const card = theme.token("--card");
    const second = parseHex(preview.secondaryColor) ?? brandTint;
    const stall = floorPlan.objects[previewIndex].stall;
    const next = [...booths];
    next[previewIndex] = {
      ...booths[previewIndex],
      floor: mix(card, brandTint, 0.7),
      wall: mix(card, second, 0.3),
      raised: true,
      outline: brandTint,
      label: {
        title: preview.name?.trim() || stall.code || "Your stall",
        subtitle: preview.name?.trim() ? stall.code : null,
        logoUrl: preview.logoUrl,
        background: card,
        foreground: theme.token("--foreground"),
        accent: brandTint,
        aspect: 8,
      },
    };
    return next;
  }, [booths, preview, previewIndex, brandTint, theme, floorPlan]);

  // The walk from the entrance only matters while previewing, so the hall's walk grid is built only then.
  const approach = useMemo(() => {
    if (!preview || previewIndex < 0) return null;
    const insights = computeHallInsights(scene);
    const walk = walkFromEntrance(scene, insights, previewIndex);
    return { walk, from: viewpointFor(scene, previewIndex, walk, APPROACH_METRES) };
    // Recomputed for a new stall or plan, not for each new token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, preview?.stallId, previewIndex]);
  const route = useMemo(() => (approach && approach.walk.length >= 2 ? { points: approach.walk, tint: brandTint } : null), [approach, brandTint]);
  const lookFrom = useMemo(() => {
    if (!preview || previewIndex < 0 || !approach) return null;
    const booth = scene.booths[previewIndex];
    return { from: approach.from, at: { x: booth.x, z: booth.z }, token: preview.token };
    // A new token replays the view; other changes do not move the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview?.token, approach]);

  const elements: ElementLook[] = useMemo(
    () =>
      scene.elements.map((element) => {
        const meta = elementMeta(element.type);
        const colours = theme.classColours(`${meta.className} ${meta.textClassName}`);
        const text = elementText(element);
        return {
          fill: colours.fill,
          edge: colours.edge,
          label: text ? { title: text, background: colours.fill, foreground: colours.text, aspect: 6 } : null,
        };
      }),
    [scene, theme]
  );

  const background = useMemo(
    () =>
      floorPlan.backgroundUrl
        ? { url: floorPlan.backgroundUrl, opacity: floorPlan.backgroundOpacity ?? 100, brightness: floorPlan.backgroundBrightness ?? 100, fit: floorPlan.backgroundFit ?? null }
        : null,
    [floorPlan]
  );
  const surfaces = useMemo(() => ({ surround: theme.token("--muted"), floor: theme.token("--card"), sky: theme.token("--card") }), [theme]);

  const sceneFocus = useMemo(
    () =>
      focus
        ? { x: (focus.x - Number(floorPlan.canvasWidth) / 2) * scene.metresPerUnit, z: (focus.y - Number(floorPlan.canvasHeight) / 2) * scene.metresPerUnit, token: focus.token }
        : null,
    // Only a new token is a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [focus?.token]
  );

  return (
    <HallScene
      scene={scene}
      booths={shownBooths}
      elements={elements}
      route={route}
      lookFrom={lookFrom}
      {...surfaces}
      fontFamily={theme.fontFamily}
      background={background}
      onSelect={(index) => onSelectStall(floorPlan.objects[index].stall)}
      resetToken={resetToken}
      focus={sceneFocus}
      animate={animate}
    />
  );
}
