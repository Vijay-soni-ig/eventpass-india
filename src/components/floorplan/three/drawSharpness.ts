/**
 * How sharply the hall is drawn while it moves. A phone with weak graphics cannot redraw a sharp picture 60 times a second,
 * so when frames come too slowly the moving picture gets softer until it keeps up. Standing still, it is always sharp.
 */

/** Slower than this (about 25 a second) and turning the hall feels like it sticks. */
const SLOW_FRAME_MS = 40;
/** A pause this long is not a slow frame: the tab was hidden or nothing moved. */
const PAUSE_MS = 500;
/** Frames looked at before each decision, so that one hiccup (a new label, a phone waking up) changes nothing. */
const FRAMES = 6;
const STEP = 0.7;
/** Softer than this, stall numbers cannot be read while walking. */
const SOFTEST = 0.75;

export class DrawSharpness {
  private last: number | null = null;
  private times: number[] = [];
  /** What this device keeps up with while the hall moves, in pixels per CSS pixel. */
  moving: number;
  /** Even the softest picture comes too slowly: this device needs less to draw. */
  strained = false;

  constructor(readonly still: number) {
    this.moving = still;
  }

  /** Call once for every frame of a movement; returns the ratio to draw this frame with. */
  frame(now: number): number {
    const took = this.last === null ? null : now - this.last;
    this.last = now;
    if (took !== null && took < PAUSE_MS) this.times.push(took);
    if (this.times.length >= FRAMES) {
      const middle = [...this.times].sort((a, b) => a - b)[FRAMES >> 1];
      if (middle > SLOW_FRAME_MS && this.moving <= Math.min(this.still, SOFTEST)) this.strained = true;
      if (middle > SLOW_FRAME_MS) this.moving = Math.min(this.still, Math.max(SOFTEST, this.moving * STEP));
      this.times = [];
    }
    return this.moving;
  }

  /** The movement ended. What was learned about the device stays. */
  rest() {
    this.last = null;
    this.times = [];
  }
}
