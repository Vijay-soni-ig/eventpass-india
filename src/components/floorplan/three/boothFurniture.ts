import { BOOTH_HEIGHT, FASCIA_HEIGHT, OPPOSITE, SIDE_FACING, WALL_THICKNESS, sidePoint, smallestSide, COUNTER, type Placed, type SceneBooth } from "./planToScene";

/**
 * Where the things an exhibitor put in their booth design stand: counter, screen and banner. Pure geometry in hall
 * metres, like planToScene. "Left" and "right" are as a visitor sees them, standing before the stall's front.
 */

export interface FurnitureChoice {
  counter?: "back" | "front" | null;
  screen?: boolean;
  banner?: "left" | "right" | null;
}

export interface FurnitureBox extends Placed {
  y: number;
  height: number;
  part: "counter" | "screen" | "stand" | "banner" | "foot";
}

/** A printed face, looking out of the stall's front. */
export interface FurniturePanel {
  part: "screen" | "banner";
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  rotationY: number;
}

const SCREEN = { width: 1.6, share: 0.55, aspect: 16 / 9, y: 1.5, depth: 0.06, rim: 0.05 };
const BANNER = { width: 0.6, share: 0.2, bottom: 0.05, fromFront: 0.3, fromEdge: 0.1, depth: 0.03, footDepth: 0.3 };
/** Clear of the box behind it, so the two do not flicker. */
const FACE_GAP = 0.01;

/** A stall under 2 m has no room for a counter. */
export const fitsCounter = (booth: Pick<Placed, "width" | "depth">) => smallestSide(booth) >= COUNTER.smallestStall;

export function boothFurniture(booth: SceneBooth, choice: FurnitureChoice): { boxes: FurnitureBox[]; panels: FurniturePanel[] } {
  const front = booth.openSides[0];
  const [along, across] = front === "n" || front === "s" ? [booth.width, booth.depth] : [booth.depth, booth.width];
  const rotationY = booth.rotationY + SIDE_FACING[front];
  const [c, s] = [Math.cos(rotationY), Math.sin(rotationY)];
  /** `inside` metres in from the front edge and `right` metres to a visitor's right of its middle. */
  const at = (inside: number, right = 0) => {
    const p = sidePoint(booth, front, -inside);
    return { x: p.x + right * c, z: p.z - right * s };
  };
  const boxes: FurnitureBox[] = [];
  const panels: FurniturePanel[] = [];

  if (choice.counter && fitsCounter(booth)) {
    const inside = choice.counter === "front" ? COUNTER.fromFront : across - COUNTER.fromWall;
    boxes.push({ part: "counter", ...at(inside), width: Math.min(COUNTER.width, along * 0.5), depth: COUNTER.depth, rotationY, y: COUNTER.height / 2, height: COUNTER.height });
  }

  if (choice.screen) {
    const width = Math.min(SCREEN.width, along * SCREEN.share);
    const height = width / SCREEN.aspect;
    // On the wall across from the front; an island has none, so there it stands on a post in the middle.
    const onWall = !booth.openSides.includes(OPPOSITE[front]);
    const inside = onWall ? across - WALL_THICKNESS - SCREEN.depth / 2 : across / 2;
    boxes.push({ part: "screen", ...at(inside), width: width + SCREEN.rim * 2, depth: SCREEN.depth, rotationY, y: SCREEN.y, height: height + SCREEN.rim * 2 });
    if (!onWall) {
      const post = SCREEN.y - height / 2;
      boxes.push({ part: "stand", ...at(inside), width: 0.1, depth: 0.1, rotationY, y: post / 2, height: post });
    }
    panels.push({ part: "screen", ...at(inside - SCREEN.depth / 2 - FACE_GAP), y: SCREEN.y, width, height, rotationY });
  }

  if (choice.banner) {
    const width = Math.min(BANNER.width, along * BANNER.share);
    const right = (along / 2 - width / 2 - BANNER.fromEdge) * (choice.banner === "right" ? 1 : -1);
    // Up to just under the name board.
    const height = BOOTH_HEIGHT - FASCIA_HEIGHT - BANNER.bottom - 0.15;
    const y = BANNER.bottom + height / 2;
    boxes.push({ part: "banner", ...at(BANNER.fromFront, right), width, depth: BANNER.depth, rotationY, y, height });
    boxes.push({ part: "foot", ...at(BANNER.fromFront, right), width, depth: BANNER.footDepth, rotationY, y: BANNER.bottom / 2, height: BANNER.bottom });
    panels.push({ part: "banner", ...at(BANNER.fromFront - BANNER.depth / 2 - FACE_GAP, right), y, width, height, rotationY });
  }
  return { boxes, panels };
}
