import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { mix } from "@/components/floorplan/three/themeColours";
import { useThemeReader } from "@/components/floorplan/three/useThemeReader";
import type { SeatHall } from "@/lib/seatView";
import { SeatViewRenderer } from "./seatViewRenderer";

export interface SeatViewHandle {
  /** Turns the head: right and up are positive, in radians. */
  look: (right: number, up: number) => void;
  lookAtStage: () => void;
}

interface Props {
  hall: SeatHall;
  seatId: string;
  people: boolean;
  /** The graphics are gone for good and the picture is blank. */
  onLost: () => void;
}

/** The stage as seen from a seat. Loaded on demand, see SeatViewDialog. */
export const SeatView3D = forwardRef<SeatViewHandle, Props>(function SeatView3D({ hall, seatId, people, onLost }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<SeatViewRenderer | null>(null);
  const lost = useRef(onLost);
  lost.current = onLost;
  const theme = useThemeReader();

  const colours = useMemo(() => {
    const card = theme.token("--card");
    const ink = theme.token("--foreground");
    return {
      floor: theme.token("--muted-foreground", 0.45), wall: theme.token("--muted"), step: theme.token("--muted-foreground", 0.3),
      seat: theme.token("--primary", 0.75), stage: theme.token("--warning", 0.45), backdrop: theme.token("--primary", 0.25), thing: mix(card, ink, 0.35),
      screen: theme.token("--info", 0.25), performer: theme.token("--destructive"), person: mix(card, ink, 0.55), skin: theme.token("--warning", 0.6), light: [1, 1, 1] as [number, number, number],
    };
  }, [theme]);

  useEffect(() => {
    if (!canvas.current) return;
    let made: SeatViewRenderer;
    try {
      made = new SeatViewRenderer(canvas.current, () => lost.current());
    } catch {
      lost.current();
      return;
    }
    view.current = made;
    return () => { view.current = null; made.dispose(); };
  }, []);
  useEffect(() => view.current?.setHall(hall, colours), [hall, colours]);
  useEffect(() => view.current?.sitDown(seatId), [seatId]);
  useEffect(() => view.current?.setPeople(people), [people]);

  useImperativeHandle(ref, () => ({
    look: (right, up) => view.current?.look(right, up),
    lookAtStage: () => view.current?.lookAtStage(),
  }), []);

  return <canvas ref={canvas} aria-hidden="true" className="block h-full w-full cursor-grab touch-none active:cursor-grabbing" />;
});
