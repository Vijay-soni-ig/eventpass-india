import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PublicFloorPlan, PublicStallSummary } from "@/hooks/usePublicExhibitions";
import { distinctZones, formatPrice, priceRange, stallMatchesFilters, stallTone, UNBOOKABLE_TONE, visitorTone, type MapView, type StallTone } from "@/components/floorplan/floorPlanView";
import { elementMeta, elementText } from "@/components/floorplan/floorPlanElements";
import HallScene, { type BoothLook, type ElementLook } from "./HallScene";
import { lampLit, peopleLook, roomLook } from "./lifeColours";
import { planToScene } from "./planToScene";
import { mix, parseHex, readableOn } from "./themeColours";
import { boothDesignLook } from "./boothDesignLook";
import { prefersReducedMotion, useThemeReader } from "./useThemeReader";
import { viewpointFor, walkFromEntrance, walkStart } from "@/components/floorplan/walk/stallInsights";
import { useHallAnalysis } from "@/components/floorplan/walk/hallInsightsClient";
import { buildWalkGrid, moveWithin } from "@/components/floorplan/walk/walkGrid";
import { walkTo } from "@/components/floorplan/walk/walkTo";

/**
 * The exhibitor's own name, logo and colours on one stall. With `token` 0 the stall just wears them; any other token
 * is "See it with my brand": the walk from the entrance is drawn and the camera flies in, again for each new token.
 */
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
  /**
   * The organizer's live map: how hot each stall is, 0 to 1 (recent bookings or visitor scans). Hot stalls glow in
   * the alert colour by their level; the rest stand plain. "pending" while the first numbers load: every stall plain
   * on the card colour, so the hall does not look quiet before anything is known.
   */
  heat?: ReadonlyMap<string, number> | "pending" | null;
  /** Drawn people in the aisles; off where the hall shows what is really happening now. */
  showPeople?: boolean;
  /** Receives a way to copy the current picture into a 2D canvas (null when the view closes), e.g. for the postcard. */
  onCapture?: (capture: ((ctx: CanvasRenderingContext2D, width: number, height: number) => void) | null) => void;
  /** Colouring and filters, exactly as on the 2D map. */
  view: MapView;
  disabledStallIds?: Set<string>;
  selectedStallId: string | null;
  /** Called with a stall the caller said can be opened; `byName` when it was chosen from the list, not in the picture. */
  onSelectStall: (stall: PublicStallSummary, byName?: boolean) => void;
  canSelect: (stall: PublicStallSummary) => boolean;
  /** Stages with a schedule: what their sign says is on, by element id, and what pressing one does. */
  stages?: { signs: ReadonlyMap<string, string | null>; selectedId: string | null; onSelect: (elementId: string) => void } | null;
  emphasis?: (stall: PublicStallSummary) => StallEmphasis;
  resetToken: number;
  /** A canvas point to fly to (same units as the 2D map's focus). */
  focus: { x: number; y: number; token: number } | null;
  /** Dress one stall in the exhibitor's brand, draw the walk to it from the entrance and look at it from there. */
  preview?: BrandPreview | null;
  /** Walking the aisles at eye height, switched from the viewer's toolbar. */
  walk?: { walking: boolean; onWalkingChange: (walking: boolean) => void };
  /** The 3D graphics are gone for good (see View3DControls). */
  onLost?: () => void;
  /** The visitor's map: stalls show who exhibits there, not status or price. */
  visitor?: boolean;
  /** A planned visit, as hall points in metres, drawn on the floor with its stops outlined. */
  plannedRoute?: { points: Array<{ x: number; z: number }>; stallIds: string[] } | null;
  /** Where the visitor said they are, as a hall point in metres: marked with a pin, and where a walk starts. */
  here?: { x: number; z: number; yaw: number } | null;
  /** Not 0: a walk follows the planned route on its own. A new number starts it again, on the route as it is then. */
  tourRoute?: number;
  /**
   * The sell-out replay: only the stalls in `taken` stand up, the rest stay low walls, and the camera circles.
   * `onCapture` receives a way to copy the picture into a 2D canvas for the video.
   */
  replay?: {
    taken: Set<string>;
    onCapture?: (capture: ((ctx: CanvasRenderingContext2D, width: number, height: number) => void) | null) => void;
  } | null;
}

/**
 * How far out from the stall's open front the "walk in" view hovers: near enough to read the name board, further for a
 * large stall so all of it is seen. It hovers this much higher than it is far, to look over the stalls across the aisle.
 */
const approachMetres = (booth: { width: number; depth: number }) => Math.max(5, Math.max(booth.width, booth.depth) * 1.1);
const APPROACH_RISE = 1.25;
/** One press of a zoom button, as on the 2D map. */
const ZOOM_STEP = 1.4;

/** The halls already entered since the page was loaded, by plan: switching between 2D and 3D does not fly in again. */
const enteredHalls = new Set<string>();

const EMPHASIS_TOKEN: Record<Exclude<StallEmphasis, null>, string> = { mine: "--primary", held: "--success", queued: "--warning" };

/**
 * The 3D hall: the same plan, colours, filters and stall details as the 2D map, with booths standing up.
 * Loaded on demand (three.js is a large download) and only offered where WebGL works.
 */
export function HallView3D({ floorPlan, view, disabledStallIds, selectedStallId, onSelectStall, canSelect, stages = null, emphasis, resetToken, focus, preview = null, walk, visitor = false, plannedRoute = null, here = null, tourRoute = 0, replay = null, heat = null, showPeople = true, onCapture, onLost }: HallView3DProps) {
  const theme = useThemeReader();
  const scene = useMemo(() => planToScene(floorPlan), [floorPlan]);
  const [animate] = useState(() => !prefersReducedMotion());

  // Whoever only looks at a hall comes in through its entrance, once. Someone who came for one stall, or for numbers, does not wait.
  const [fromEntrance] = useState(() => !heat && !replay && !preview && !focus && !walk?.walking && showPeople && !enteredHalls.has(floorPlan.id));
  useEffect(() => void enteredHalls.add(floorPlan.id), [floorPlan.id]);

  const stalls = useMemo(() => floorPlan.objects.map((o) => o.stall), [floorPlan]);
  const range = useMemo(() => priceRange(stalls), [stalls]);
  const zones = useMemo(() => distinctZones(stalls), [stalls]);

  const routeStops = useMemo(() => new Set(plannedRoute?.stallIds ?? []), [plannedRoute]);
  const booths: BoothLook[] = useMemo(() => {
    const card = theme.token("--card");
    const foreground = theme.token("--foreground");
    const replayTaken = replay?.taken ?? null;
    const muted = theme.token("--muted-foreground", 0.12);
    const mutedWall = theme.token("--muted-foreground", 0.05);
    return floorPlan.objects.map((object) => {
      const stall = object.stall;
      // Not taken yet at this point of the replay: a low, plain outline that cannot be opened.
      if (replayTaken && !replayTaken.has(stall.id)) return { floor: muted, wall: mutedWall, raised: false, selectable: false, outline: null, label: null };
      if (heat === "pending") {
        return {
          floor: card,
          wall: theme.token("--border"),
          raised: true,
          selectable: false,
          outline: null,
          label: object.labelVisible
            ? { title: stall.code ?? stall.stallType ?? "Stall", subtitle: stall.exhibitor?.name ?? null, logoUrl: stall.exhibitor?.logoUrl ?? null, background: card, foreground, accent: null, aspect: 8 }
            : null,
        };
      }
      if (heat) {
        const level = heat.get(stall.id) ?? 0;
        return {
          floor: level > 0 ? theme.token("--destructive", 0.25 + 0.6 * level) : muted,
          wall: level > 0 ? theme.token("--destructive", 0.08 + 0.17 * level) : mutedWall,
          raised: true,
          selectable: false,
          outline: level >= 0.8 ? theme.token("--destructive") : null,
          label: object.labelVisible
            ? { title: stall.code ?? stall.stallType ?? "Stall", subtitle: stall.exhibitor?.name ?? null, logoUrl: stall.exhibitor?.logoUrl ?? null, background: card, foreground, accent: level > 0 ? theme.token("--destructive") : null, aspect: 8 }
            : null,
        };
      }
      const visible = visitor || stallMatchesFilters(stall, view, disabledStallIds);
      // A stall this exhibitor cannot pick is greyed like on the 2D picker.
      const tone: StallTone = visitor
        ? visitorTone(stall)
        : disabledStallIds?.has(stall.id) && stall.status === "available"
          ? UNBOOKABLE_TONE
          : stallTone(stall, view, range, zones);
      // In the replay a taken stall stands out in the brand colour (the sold status colour is deliberately quiet).
      const mark = replayTaken ? "mine" : emphasis?.(stall) ?? (routeStops.has(stall.id) ? "mine" : null);
      const selected = selectedStallId === stall.id;
      const lead = selected ? "--primary" : mark ? EMPHASIS_TOKEN[mark] : tone.token;
      // Lit 3D surfaces wash colours out, so floors carry a stronger share of the colour than the 2D tiles do.
      const floorAlpha = selected ? 0.75 : mark ? 0.6 : tone.muted ? Math.max(0.2, tone.alpha) : Math.min(0.85, Math.max(0.4, tone.alpha * 2.2));
      return {
        floor: theme.token(lead, floorAlpha),
        wall: theme.token(lead, selected ? 0.22 : tone.muted && !mark ? 0.04 : 0.1),
        raised: visible,
        selectable: visible && canSelect(stall),
        outline: selected ? theme.token("--primary") : mark && !replayTaken ? theme.token(EMPHASIS_TOKEN[mark]) : null,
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
  }, [theme, floorPlan, view, range, zones, disabledStallIds, emphasis, selectedStallId, canSelect, visitor, routeStops, replay?.taken, heat]);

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
      // The exhibitor's own stall keeps the outline the legend shows for it.
      outline: preview.token === 0 ? booths[previewIndex].outline ?? brandTint : brandTint,
      label: {
        title: preview.name?.trim() || stall.code || "Your stall",
        // The name has the whole board to itself, so it can be read from the aisle.
        subtitle: null,
        logoUrl: preview.logoUrl,
        background: card,
        foreground: theme.token("--foreground"),
        accent: brandTint,
        aspect: 8,
      },
    };
    return next;
  }, [booths, preview, previewIndex, brandTint, theme, floorPlan]);

  // Where walls show a measurement (the live map) or who has booked by then (the replay), booth designs would hide it.
  const wearsDesigns = !heat && !replay;
  // The number on each floor and what the exhibitor put in the stall, on top of the stall's colours.
  const dressedBooths: BoothLook[] = useMemo(() => {
    const [light, dark] = [theme.token("--card"), theme.token("--foreground")];
    const lit = lampLit(theme);
    return shownBooths.map((shown, i) => {
      const look = { ...shown, floor: mix(shown.floor, lit(shown.floor), 0.4), wall: lit(shown.wall) };
      const { labelVisible, stall } = floorPlan.objects[i];
      return {
        ...look,
        number: labelVisible && stall.code ? { code: stall.code, colour: readableOn(look.floor, dark, light) } : null,
        counter: !!stall.exhibitor || i === previewIndex,
        ...(wearsDesigns && look.raised && stall.exhibitor?.booth ? boothDesignLook(stall.exhibitor.booth, { name: stall.exhibitor.name, logoUrl: stall.exhibitor.logoUrl }, theme) : {}),
      };
    });
  }, [shownBooths, floorPlan, theme, previewIndex, wearsDesigns]);

  // The walk from the entrance only matters while previewing, so the hall's walk analysis is asked for only then. It
  // is worked out in the background; the camera flies in once it is ready.
  const previewing = !!preview && preview.token !== 0 && previewIndex >= 0;
  const { analysis, failed } = useHallAnalysis(previewing ? scene : null, () => ({ scene }));
  const approach = useMemo(() => {
    if (!previewing || (!analysis && !failed)) return null;
    // Without the analysis there is no walk to draw, but the camera still flies to the stall's front.
    const walk = analysis ? walkFromEntrance(scene, analysis.insights, previewIndex) : [];
    const metres = approachMetres(scene.booths[previewIndex]);
    return { walk, from: { ...viewpointFor(scene, previewIndex, walk, metres), y: metres * APPROACH_RISE } };
    // Recomputed for a new stall or plan, not for each new token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, preview?.stallId, previewIndex, analysis, failed]);
  const route = useMemo(() => {
    if (approach && approach.walk.length >= 2) return { points: approach.walk, tint: brandTint };
    if (plannedRoute && plannedRoute.points.length >= 2) return { points: plannedRoute.points, tint: theme.token("--primary") };
    return null;
  }, [approach, brandTint, plannedRoute, theme]);
  const pin = useMemo(() => (here ? { x: here.x, z: here.z, tint: theme.token("--primary") } : null), [here, theme]);
  const lookFrom = useMemo(() => {
    if (!preview || !previewing || !approach) return null;
    const booth = scene.booths[previewIndex];
    return { from: approach.from, at: { x: booth.x, z: booth.z }, token: preview.token };
    // A new token replays the view; other changes do not move the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview?.token, approach]);

  const elements: ElementLook[] = useMemo(
    () =>
      scene.elements.map((element, i) => {
        const meta = elementMeta(element.type);
        const colours = theme.classColours(`${meta.className} ${meta.textClassName}`);
        const text = elementText(element);
        const id = floorPlan.elements?.[i]?.id;
        const pressable = !!id && !!stages?.signs.has(id);
        const chosen = pressable && stages?.selectedId === id;
        return {
          selectable: pressable,
          fill: chosen ? theme.token("--primary", 0.75) : colours.fill,
          edge: colours.edge,
          label: text ? { title: text, subtitle: pressable ? stages?.signs.get(id) : null, background: colours.fill, foreground: colours.text, aspect: 6 } : null,
        };
      }),
    [scene, theme, floorPlan, stages]
  );

  const background = useMemo(
    () =>
      floorPlan.backgroundUrl
        ? { url: floorPlan.backgroundUrl, opacity: floorPlan.backgroundOpacity ?? 100, brightness: floorPlan.backgroundBrightness ?? 100, fit: floorPlan.backgroundFit ?? null }
        : null,
    [floorPlan]
  );
  const surfaces = useMemo(() => ({ surround: theme.token("--muted"), floor: lampLit(theme)(theme.token("--card")), sky: theme.token("--card"), room: roomLook(theme) }), [theme]);
  // With a measurement on the stalls, people in the aisles would look like part of it.
  const lively = showPeople && !heat && !replay;
  const people = useMemo(() => (lively ? peopleLook(theme) : null), [lively, theme]);

  const sceneFocus = useMemo(
    () => {
      if (!focus) return null;
      const x = (focus.x - Number(floorPlan.canvasWidth) / 2) * scene.metresPerUnit;
      const z = (focus.y - Number(floorPlan.canvasHeight) / 2) * scene.metresPerUnit;
      // A stall is seen from its front, where its name is, not from behind its back wall.
      const index = scene.booths.findIndex((booth) => Math.hypot(booth.x - x, booth.z - z) < 0.1);
      return { x, z, from: index < 0 ? undefined : viewpointFor(scene, index, [], 9), token: focus.token };
    },
    // Only a new token is a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [focus?.token]
  );

  const walking = !!walk?.walking;
  // The walk grid is only built once somebody starts walking.
  const sceneWalk = useMemo(() => {
    if (!walking) return null;
    const grid = buildWalkGrid(scene);
    const move = (x: number, z: number, dx: number, dz: number) => moveWithin(grid, x, z, dx, dz);
    const pathTo = (from: { x: number; z: number }, to: { x: number; z: number }) => walkTo(grid, from, to);
    const tour = tourRoute && plannedRoute && plannedRoute.points.length >= 2 ? plannedRoute.points : null;
    if (tour) {
      const [a, b] = tour;
      return { start: { x: a.x, z: a.z, yaw: Math.atan2(b.x - a.x, b.z - a.z) }, move, pathTo, tour };
    }
    return { start: here ?? walkStart(scene, grid), move, pathTo };
    // A new route or place while walking does not restart the walk.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walking, scene, tourRoute]);
  const [walkInput, setWalkInput] = useState({ move: 0, turn: 0 });
  useEffect(() => {
    if (!walking) setWalkInput({ move: 0, turn: 0 });
  }, [walking]);

  const [zoom, setZoom] = useState<{ factor: number; token: number } | null>(null);
  const zoomBy = (factor: number) => setZoom((last) => ({ factor, token: (last?.token ?? 0) + 1 }));
  // The stalls that can be opened, for people who do not use the picture: by keyboard or screen reader.
  const openable = useMemo(
    () => floorPlan.objects.flatMap(({ stall }, i) => (shownBooths[i]?.selectable ? [stall] : [])).sort((a, b) => (a.code ?? "").localeCompare(b.code ?? "", "en", { numeric: true })),
    [floorPlan, shownBooths]
  );
  const openableStages = useMemo(
    () => (floorPlan.elements ?? []).flatMap(({ id, label }) => (id && stages?.signs.has(id) ? [{ id, name: [label?.trim() || "Stage", stages.signs.get(id)].filter(Boolean).join(" · ") }] : [])),
    [floorPlan, stages]
  );
  const [hovered, setHovered] = useState<{ index: number; x: number; y: number } | null>(null);
  const hoveredStall = hovered && !replay ? floorPlan.objects[hovered.index]?.stall : null;
  const hoveredEmphasis = hoveredStall ? emphasis?.(hoveredStall) : null;

  return (
    <>
    <HallScene
      scene={scene}
      booths={dressedBooths}
      elements={elements}
      route={route}
      here={pin}
      lookFrom={lookFrom}
      {...surfaces}
      fontFamily={theme.fontFamily}
      background={background}
      people={people}
      onSelect={(index) => onSelectStall(floorPlan.objects[index].stall)}
      onSelectElement={(index) => {
        const id = floorPlan.elements?.[index]?.id;
        if (id) stages?.onSelect(id);
      }}
      resetToken={resetToken}
      focus={sceneFocus}
      animate={animate}
      fromEntrance={fromEntrance}
      walk={sceneWalk}
      walkInput={walkInput}
      onWalkEnd={() => walk?.onWalkingChange(false)}
      zoom={zoom}
      onHover={setHovered}
      onLost={onLost}
      orbit={!!replay && animate}
      // A picture asked for while flying in is of the stall, so it waits until the flight can start.
      onCapture={replay?.onCapture ?? (previewing && !approach ? undefined : onCapture)}
      label={
        walking
          ? "Walking through the hall at eye height. The people are drawn, not real visitors. Use the arrow keys or the buttons to walk and turn, plus and minus to look nearer, or press the floor to walk there."
          : shownBooths.some((booth) => booth.selectable)
            ? "3D view of the hall. Click a booth to see its details, or choose it from the list that follows."
            : "3D view of the hall. Switch to 2D to read each stall."
      }
    />
    {hovered && hoveredStall && (
      // The same words as the 2D map's tooltip. For the mouse only: a tap opens the details, and 2D serves the keyboard.
      <div
        aria-hidden="true"
        data-testid="hall-3d-name"
        className="pointer-events-none absolute z-10 w-max max-w-60 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-3 py-1.5 text-sm text-popover-foreground shadow-md"
        style={{ left: `clamp(7.75rem, ${hovered.x}px, calc(100% - 7.75rem))`, top: `max(6rem, ${hovered.y}px)` }}
      >
        <p className="font-medium">Stall {hoveredStall.code ?? hoveredStall.id.slice(0, 6)}</p>
        {!visitor && <p className="capitalize text-muted-foreground">{[hoveredStall.stallType, hoveredStall.status].filter(Boolean).join(" • ")}</p>}
        {hoveredStall.exhibitor && <p className="font-medium">{hoveredStall.exhibitor.name}</p>}
        {hoveredEmphasis === "mine" && <p className="font-medium text-primary">Your stall</p>}
        {hoveredEmphasis === "held" && <p className="font-medium text-success-ink">Held for you</p>}
        {!visitor && hoveredStall.status === "available" && <p className="font-medium text-primary">{formatPrice(hoveredStall.price)}</p>}
      </div>
    )}
    {!walking && !replay && openable.length + openableStages.length > 0 && (
      <PlaceJump
        places={[...openable.map((stall) => ({ id: stall.id, name: [stall.code ?? stall.id.slice(0, 6), stall.exhibitor?.name].filter(Boolean).join(" · ") })), ...openableStages]}
        kind={openableStages.length > 0 ? "place" : "stall"}
        onOpen={(id) => {
          const stall = openable.find((s) => s.id === id);
          if (stall) onSelectStall(stall, true);
          else stages?.onSelect(id);
        }}
      />
    )}
    {walking && <WalkPad onChange={setWalkInput} />}
    {!replay && (
      <div role="group" aria-label="Zoom" className={walking ? "absolute right-3 top-3 flex flex-col gap-1" : "absolute bottom-3 right-3 flex flex-col gap-1 max-xl:group-data-[card=true]/plan:bottom-auto max-xl:group-data-[card=true]/plan:top-3 group-data-[covered=true]/plan:bottom-auto group-data-[covered=true]/plan:top-1/2 group-data-[covered=true]/plan:-translate-y-1/2"}>
        <Button type="button" size="icon" variant="outline" className="h-11 w-11 shrink-0 bg-card shadow-sm md:h-8 md:w-8" aria-label="Zoom in" onClick={() => zoomBy(1 / ZOOM_STEP)}>
          <ZoomIn className="w-4 h-4" />
        </Button>
        <Button type="button" size="icon" variant="outline" className="h-11 w-11 shrink-0 bg-card shadow-sm md:h-8 md:w-8" aria-label="Zoom out" onClick={() => zoomBy(ZOOM_STEP)}>
          <ZoomOut className="w-4 h-4" />
        </Button>
      </div>
    )}
    </>
  );
}

/** Opens a stall or a stage by its name, as pressing it in the picture does. Only seen once reached with the keyboard. */
function PlaceJump({ places, kind, onOpen }: { places: Array<{ id: string; name: string }>; kind: "stall" | "place"; onOpen: (id: string) => void }) {
  const [chosen, setChosen] = useState("");
  const place = places.find((p) => p.id === chosen) ?? places[0];
  return (
    <form
      className="sr-only focus-within:not-sr-only focus-within:absolute focus-within:left-3 focus-within:top-3 focus-within:z-10 focus-within:flex focus-within:max-w-[calc(100%-1.5rem)] focus-within:gap-2 focus-within:rounded-lg focus-within:border focus-within:bg-card focus-within:p-2 focus-within:shadow-md"
      onSubmit={(event) => {
        event.preventDefault();
        onOpen(place.id);
      }}
    >
      <select data-place-jump aria-label={kind === "stall" ? "Stall to open" : "Stall or stage to open"} value={place.id} onChange={(event) => setChosen(event.target.value)} className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {places.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <Button type="submit" className="shrink-0">Open {kind}</Button>
    </form>
  );
}

const PAD_BUTTONS = [
  { label: "Walk forward", icon: ArrowUp, input: { move: 1, turn: 0 }, place: "col-start-2" },
  { label: "Turn left", icon: ArrowLeft, input: { move: 0, turn: -1 }, place: "col-start-1 row-start-2" },
  { label: "Walk back", icon: ArrowDown, input: { move: -1, turn: 0 }, place: "col-start-2 row-start-2" },
  { label: "Turn right", icon: ArrowRight, input: { move: 0, turn: 1 }, place: "col-start-3 row-start-2" },
] as const;

/** Hold-to-walk buttons over the hall, for touch screens (and anyone who prefers them to the keys). */
function WalkPad({ onChange }: { onChange: (input: { move: number; turn: number }) => void }) {
  const release = () => onChange({ move: 0, turn: 0 });
  return (
    <div role="group" aria-label="Walk controls" className="absolute bottom-3 right-3 grid grid-cols-3 gap-1 max-xl:group-data-[card=true]/plan:bottom-16 group-data-[covered=true]/plan:bottom-auto group-data-[covered=true]/plan:top-1/2 group-data-[covered=true]/plan:-translate-y-1/2">
      {PAD_BUTTONS.map(({ label, icon: Icon, input, place }) => (
        <Button
          key={label}
          type="button"
          size="icon"
          variant="outline"
          aria-label={label}
          className={`h-11 w-11 shrink-0 bg-card shadow-sm md:h-8 md:w-8 ${place}`}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            onChange(input);
          }}
          onPointerUp={release}
          onPointerCancel={release}
          onLostPointerCapture={release}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onChange(input);
            }
          }}
          onKeyUp={release}
          onBlur={release}
          onContextMenu={(event) => event.preventDefault()}
        >
          <Icon className="w-4 h-4" />
        </Button>
      ))}
    </div>
  );
}
