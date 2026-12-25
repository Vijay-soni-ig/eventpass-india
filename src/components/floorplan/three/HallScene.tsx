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
}

/** Hosts one HallRenderer and feeds it the latest data, reset and focus requests. */
export default function HallScene({ onSelect, resetToken, focus, animate, route = null, lookFrom = null, ...data }: HallSceneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<HallRenderer | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (!hostRef.current) return;
    const renderer = new HallRenderer(hostRef.current, { animate, onSelect: (i) => onSelectRef.current(i) });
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

  return <div ref={hostRef} className="h-full w-full" />;
}
