import { useEffect, useRef } from "react";
import { HallRenderer, type HallData } from "./hallRenderer";
import type { RGB } from "./themeColours";

export type { BoothLook, ElementLook } from "./hallRenderer";

export interface HallSceneProps extends HallData {
  onSelect: (boothIndex: number) => void;
  /** Bumped to fly back to the overview. */
  resetToken: number;
  /** A hall point (metres) to fly to whenever `token` changes. */
  focus: { x: number; z: number; token: number } | null;
  /** Rise the hall out of the plan on first show; off for reduced motion. */
  animate: boolean;
  /** A walk drawn on the floor (hall points), e.g. from the entrance to a stall. */
  route?: { points: Array<{ x: number; z: number }>; tint: RGB } | null;
  /** Stand at `from` and look at `at` whenever `token` changes. */
  lookFrom?: { from: { x: number; z: number }; at: { x: number; z: number }; token: number } | null;
  /** While set, walk the aisles from `start`; `move` keeps the walker in the aisles. Cleared: back to the overview. */
  walk?: {
    start: { x: number; z: number; yaw: number };
    move: (x: number, z: number, dx: number, dz: number) => { x: number; z: number };
    /** A path (hall points) to walk along on its own until the walker takes over. */
    tour?: Array<{ x: number; z: number }> | null;
  } | null;
  /** The on-screen walk buttons held: move -1 back / 1 forward, turn -1 left / 1 right. */
  walkInput?: { move: number; turn: number };
  /** The walk ended from inside the view (Esc, a search, Reset view). */
  onWalkEnd?: () => void;
  /** What the picture shows, for screen readers. */
  label: string;
  /** Slowly circle the hall. */
  orbit?: boolean;
  /** Receives a way to copy the current picture into a 2D canvas (null when the view closes), for recording. */
  onCapture?: (capture: ((ctx: CanvasRenderingContext2D, width: number, height: number) => void) | null) => void;
}

/** Hosts one HallRenderer and feeds it the latest data, reset and focus requests. */
export default function HallScene({ onSelect, resetToken, focus, animate, route = null, lookFrom = null, walk = null, walkInput, onWalkEnd, label, orbit = false, onCapture, ...data }: HallSceneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<HallRenderer | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onWalkEndRef = useRef(onWalkEnd);
  onWalkEndRef.current = onWalkEnd;

  useEffect(() => {
    if (!hostRef.current) return;
    const renderer = new HallRenderer(hostRef.current, { animate, onSelect: (i) => onSelectRef.current(i), onWalkEnd: () => onWalkEndRef.current?.() });
    rendererRef.current = renderer;
    return () => {
      renderer.dispose();
      rendererRef.current = null;
    };
    // The renderer lives as long as the view; motion preference is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { scene, booths, elements, surround, floor, sky, fontFamily, background } = data;
  useEffect(() => {
    rendererRef.current?.setData({ scene, booths, elements, surround, floor, sky, fontFamily, background });
  }, [scene, booths, elements, surround, floor, sky, fontFamily, background]);

  const firstReset = useRef(resetToken);
  useEffect(() => {
    if (resetToken !== firstReset.current) rendererRef.current?.reset();
  }, [resetToken]);

  // A focus asked for before the 3D view opened is not replayed over the opening.
  const firstFocus = useRef(focus?.token);
  useEffect(() => {
    if (focus && focus.token !== firstFocus.current) rendererRef.current?.focus(focus.x, focus.z);
    // Only a new token is a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.token]);

  useEffect(() => {
    rendererRef.current?.showRoute(route?.points ?? null, route?.tint ?? [0, 0, 0]);
  }, [route]);

  useEffect(() => {
    if (lookFrom) rendererRef.current?.lookFrom(lookFrom.from, lookFrom.at);
    // Only a new token is a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookFrom?.token]);

  useEffect(() => {
    if (walk) rendererRef.current?.startWalk(walk.start, walk.move, walk.tour ?? null);
    else rendererRef.current?.stopWalk();
  }, [walk]);

  useEffect(() => {
    rendererRef.current?.setWalkInput(walkInput ?? { move: 0, turn: 0 });
  }, [walkInput]);

  useEffect(() => {
    rendererRef.current?.setOrbit(orbit);
  }, [orbit]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer || !onCapture) return;
    onCapture((ctx, width, height) => renderer.captureFrame(ctx, width, height));
    return () => onCapture(null);
  }, [onCapture]);

  return <div ref={hostRef} role="img" aria-label={label} className="h-full w-full" />;
}
