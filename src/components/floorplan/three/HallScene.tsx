import { useEffect, useRef } from "react";
import { HallRenderer, type HallData } from "./hallRenderer";

export type { BoothLook, ElementLook } from "./hallRenderer";

export interface HallSceneProps extends HallData {
  onSelect: (boothIndex: number) => void;
  /** Bumped to fly back to the overview. */
  resetToken: number;
  /** A hall point (metres) to fly to whenever `token` changes. */
  focus: { x: number; z: number; token: number } | null;
  /** Rise the hall out of the plan on first show; off for reduced motion. */
  animate: boolean;
}

/** Hosts one HallRenderer and feeds it the latest data, reset and focus requests. */
export default function HallScene({ onSelect, resetToken, focus, animate, ...data }: HallSceneProps) {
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

  return <div ref={hostRef} className="h-full w-full" />;
}
