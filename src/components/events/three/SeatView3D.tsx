import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { peopleLook } from "@/components/floorplan/three/lifeColours";
import { mix, type RGB } from "@/components/floorplan/three/themeColours";
import { useThemeReader } from "@/components/floorplan/three/useThemeReader";
import type { SeatHall } from "@/lib/seatView";
import { SeatViewRenderer } from "./seatViewRenderer";

export interface SeatViewHandle {
  /** Turns the head: right and up are positive, in radians. */
  look: (right: number, up: number) => void;
  lookAtStage: () => void;
  /** More than 1 brings the stage nearer. */
  zoomBy: (factor: number) => void;
}

interface Props {
  hall: SeatHall;
  seatId: string;
  people: boolean;
  /** The graphics are gone for good and the picture is blank. */
  onLost: () => void;
  /** 1 is what the eyes see from the seat. */
  onZoom: (zoom: number) => void;
}

/** The stage as seen from a seat. Loaded on demand, see SeatViewDialog. */
export const SeatView3D = forwardRef<SeatViewHandle, Props>(function SeatView3D({ hall, seatId, people, onLost, onZoom }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<SeatViewRenderer | null>(null);
  const lost = useRef(onLost);
  lost.current = onLost;
  const theme = useThemeReader();

  const colours = useMemo(() => {
    const card = theme.token("--card");
    const ink = theme.token("--foreground");
    // During a show the hall is dark, with a light theme as well as with a dark one.
    const [dark, pale] = card[1] < ink[1] ? [card, ink] : [ink, card];
    const dim = (name: string, strength: number) => mix(dark, theme.token(name), strength);
    const look = peopleLook(theme);
    return {
      floor: mix(dark, pale, 0.14), wall: mix(dark, pale, 0.2), step: mix(dark, pale, 0.3),
      seat: dim("--primary", 0.75), stage: dim("--warning", 0.35), curtain: dim("--destructive", 0.6), thing: mix(dark, pale, 0.45),
      screen: mix(pale, theme.token("--info"), 0.3), performer: theme.token("--info"), person: mix(dark, pale, 0.1), skin: look.skin,
      audience: { clothes: look.clothes.map((c) => mix(dark, c, 0.6)), hair: look.hair.map((c) => mix(dark, c, 0.7)), skin: look.skin.map((c) => mix(dark, c, 0.8)) }, light: [1, 1, 1] as RGB,
      lamps: ["--primary", "--warning", "--destructive", "--info"].map((name) => theme.token(name)),
    };
  }, [theme]);

  useEffect(() => {
    if (!canvas.current) return;
    let made: SeatViewRenderer;
    try {
      made = new SeatViewRenderer(canvas.current, () => lost.current(), onZoom);
    } catch {
      lost.current();
      return;
    }
    view.current = made;
    return () => { view.current = null; made.dispose(); };
  }, [onZoom]);
  useEffect(() => view.current?.setHall(hall, colours), [hall, colours]);
  useEffect(() => view.current?.sitDown(seatId), [seatId]);
  useEffect(() => view.current?.setPeople(people), [people]);

  useImperativeHandle(ref, () => ({
    look: (right, up) => view.current?.look(right, up),
    lookAtStage: () => view.current?.lookAtStage(),
    zoomBy: (factor) => view.current?.zoomBy(factor),
  }), []);

  return <canvas ref={canvas} aria-hidden="true" className="block h-full w-full cursor-grab touch-none active:cursor-grabbing" />;
});
