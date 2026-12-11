import { describe, expect, it } from "vitest";
import { detectStallShapes, otsuThreshold, type RasterImage } from "./rasterDetect";
import { buildCandidates, fitToFrame } from "./candidates";

function blank(width: number, height: number, paper = 255): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set([paper, paper, paper, 255], i * 4);
  return { width, height, data };
}

function dot(img: RasterImage, x: number, y: number, ink: number) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  img.data.set([ink, ink, ink, 255], (Math.round(y) * img.width + Math.round(x)) * 4);
}

function line(img: RasterImage, x1: number, y1: number, x2: number, y2: number, thick: number, ink: number) {
  const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2);
  for (let s = 0; s <= steps; s += 1) {
    const x = x1 + ((x2 - x1) * s) / steps;
    const y = y1 + ((y2 - y1) * s) / steps;
    for (let dx = 0; dx < thick; dx += 1) for (let dy = 0; dy < thick; dy += 1) dot(img, x + dx - thick / 2, y + dy - thick / 2, ink);
  }
}

function outline(img: RasterImage, x: number, y: number, w: number, h: number, ink = 0, thick = 3) {
  line(img, x, y, x + w, y, thick, ink);
  line(img, x + w, y, x + w, y + h, thick, ink);
  line(img, x + w, y + h, x, y + h, thick, ink);
  line(img, x, y + h, x, y, thick, ink);
}

function grid(img: RasterImage, cols: number, rows: number, ink = 0) {
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) outline(img, 60 + c * 120, 60 + r * 100, 100, 60, ink);
}

function fillRect(img: RasterImage, x: number, y: number, w: number, h: number, rgb: [number, number, number]) {
  for (let yy = y; yy < y + h; yy += 1) for (let xx = x; xx < x + w; xx += 1) img.data.set([rgb[0], rgb[1], rgb[2], 255], (yy * img.width + xx) * 4);
}

/** Solid coloured stalls with a few dark specks standing in for the stall number. */
function filledGrid(img: RasterImage, cols: number, rows: number, rgb: [number, number, number] = [90, 150, 200]) {
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x = 60 + c * 120;
      const y = 60 + r * 100;
      fillRect(img, x, y, 100, 60, rgb);
      for (let k = 0; k < 4; k += 1) fillRect(img, x + 40 + k * 5, y + 25, 3, 8, [20, 20, 20]);
    }
  }
}

const bounds = (points: Array<[number, number]>) => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

describe("otsuThreshold", () => {
  it("separates ink from paper", () => {
    const gray = new Uint8Array(1000).fill(250);
    for (let i = 0; i < 200; i += 1) gray[i] = 10;
    const t = otsuThreshold(gray);
    expect(t).toBeGreaterThanOrEqual(10);
    expect(t).toBeLessThan(250);
  });
});

describe("small stalls with a number on them", () => {
  it("finds small colour blocks whose number takes much of the box", () => {
    const img = blank(600, 300);
    for (let c = 0; c < 8; c += 1) {
      const x = 60 + c * 60;
      fillRect(img, x, 100, 24, 18, [240, 130, 70]);
      // Lettering that fills about a third of the block.
      fillRect(img, x + 6, 105, 3, 8, [250, 250, 250]);
      fillRect(img, x + 11, 105, 3, 8, [250, 250, 250]);
      fillRect(img, x + 16, 105, 3, 8, [250, 250, 250]);
    }
    expect(detectStallShapes(img).length).toBe(8);
  });
});

describe("small colour blocks that are not stalls", () => {
  it("does not take the thin rows of a printed list for stalls", () => {
    const img = blank(500, 300);
    for (let c = 0; c < 6; c += 1) {
      const x = 40 + c * 60;
      fillRect(img, x, 60, 50, 30, [240, 130, 70]);
    }
    // A printed list: thin coloured rows.
    for (let r = 0; r < 6; r += 1) fillRect(img, 300, 150 + r * 10, 120, 5, [150, 200, 150]);
    expect(detectStallShapes(img).length).toBe(6);
  });
});

describe("letters are not stalls", () => {
  it("ignores the hole inside thickly stroked lettering but keeps thinly outlined stalls", () => {
    const img = blank(900, 500);
    // Stalls: outlines 3 px thick around 100x60 boxes.
    for (let c = 0; c < 4; c += 1) outline(img, 40 + c * 140, 300, 100, 60);
    // Big lettering: the hole of each "O" is 34x30 inside a stroke 12 px thick.
    for (let c = 0; c < 4; c += 1) {
      const x = 60 + c * 120;
      for (let t = 0; t < 12; t += 1) outline(img, x + t, 60 + t, 34 + 2 * 12 - 2 * t, 30 + 2 * 12 - 2 * t, 0, 1);
    }
    const found = detectStallShapes(img);
    expect(found.length).toBe(4);
    for (const shape of found) expect(Math.min(...shape.points.map((p) => p[1]))).toBeGreaterThan(250);
  });

  it("does not report a letter's hole a second time as a flat-colour block", () => {
    const img = blank(900, 500);
    for (let c = 0; c < 4; c += 1) outline(img, 40 + c * 140, 300, 100, 60);
    const x = 100;
    for (let t = 0; t < 12; t += 1) outline(img, x + t, 60 + t, 62 - 2 * t, 54 - 2 * t, 0, 1);
    expect(detectStallShapes(img).every((s) => Math.min(...s.points.map((p) => p[1])) > 250)).toBe(true);
  });
});

describe("narrow stalls", () => {
  it("keeps a column of narrow stalls beside much bigger ones", () => {
    const img = blank(900, 500);
    for (let r = 0; r < 2; r += 1) for (let c = 0; c < 4; c += 1) outline(img, 40 + c * 140, 40 + r * 140, 120, 120);
    for (let k = 0; k < 4; k += 1) outline(img, 700, 40 + k * 100, 28, 66);
    const shapes = detectStallShapes(img);
    expect(shapes.length).toBe(12);
  });
});

describe("detectStallShapes", () => {
  it("finds every outlined stall in a grid with the right size", () => {
    const img = blank(800, 500);
    grid(img, 5, 3);
    const shapes = detectStallShapes(img);
    expect(shapes).toHaveLength(15);
    for (const s of shapes) {
      const { w, h } = bounds(s.points);
      expect(w).toBeGreaterThan(90);
      expect(w).toBeLessThan(102);
      expect(h).toBeGreaterThan(50);
      expect(h).toBeLessThan(62);
    }
  });

  it("does not report the hall outline or the aisles as stalls", () => {
    const img = blank(800, 500);
    outline(img, 20, 20, 760, 460);
    grid(img, 5, 3);
    expect(detectStallShapes(img)).toHaveLength(15);
  });

  it("works on light lines over a dark background", () => {
    const img = blank(800, 500, 20);
    grid(img, 4, 2, 240);
    expect(detectStallShapes(img)).toHaveLength(8);
  });

  it("ignores text-like specks inside stalls", () => {
    const img = blank(800, 500);
    grid(img, 3, 2);
    for (let r = 0; r < 2; r += 1) for (let c = 0; c < 3; c += 1) for (let k = 0; k < 6; k += 1) line(img, 90 + c * 120 + k * 6, 85 + r * 100, 90 + c * 120 + k * 6, 100 + r * 100, 2, 0);
    expect(detectStallShapes(img)).toHaveLength(6);
  });

  it("still finds a stall whose outline has a one pixel gap", () => {
    const img = blank(400, 300);
    outline(img, 60, 60, 100, 60);
    // Break the top edge in one pixel column.
    for (let y = 56; y < 66; y += 1) dot(img, 110, y, 255);
    expect(detectStallShapes(img)).toHaveLength(1);
  });

  it("measures a rotated stall's angle", () => {
    const img = blank(500, 400);
    const a = (20 * Math.PI) / 180;
    const p = (x: number, y: number): [number, number] => [250 + x * Math.cos(a) - y * Math.sin(a), 200 + x * Math.sin(a) + y * Math.cos(a)];
    const [c1, c2, c3, c4] = [p(-80, -40), p(80, -40), p(80, 40), p(-80, 40)];
    line(img, ...c1, ...c2, 3, 0);
    line(img, ...c2, ...c3, 3, 0);
    line(img, ...c3, ...c4, 3, 0);
    line(img, ...c4, ...c1, 3, 0);
    const candidates = buildCandidates(detectStallShapes(img));
    expect(candidates).toHaveLength(1);
    expect(Math.abs(candidates[0].rotation - 20)).toBeLessThan(3);
    expect(candidates[0].width).toBeGreaterThan(150);
  });

  it("finds stalls drawn as solid colour blocks, ignoring the number printed on them", () => {
    const img = blank(800, 500);
    filledGrid(img, 5, 3);
    const shapes = detectStallShapes(img);
    expect(shapes).toHaveLength(15);
    for (const s of shapes) {
      const { w, h } = bounds(s.points);
      expect(w).toBeGreaterThan(95);
      expect(w).toBeLessThan(105);
      expect(h).toBeGreaterThan(55);
      expect(h).toBeLessThan(65);
    }
  });

  it("does not report a filled stall twice when it also has an outline", () => {
    const img = blank(800, 500);
    filledGrid(img, 4, 2);
    for (let r = 0; r < 2; r += 1) for (let c = 0; c < 4; c += 1) outline(img, 60 + c * 120, 60 + r * 100, 100, 60);
    expect(detectStallShapes(img)).toHaveLength(8);
  });

  it("does not treat a thin wall strip as a stall", () => {
    const img = blank(800, 500);
    filledGrid(img, 4, 2);
    fillRect(img, 20, 300, 760, 6, [90, 150, 200]);
    expect(detectStallShapes(img)).toHaveLength(8);
  });

  it("does not report thin slivers between hatch lines as stalls", () => {
    const img = blank(800, 500);
    outline(img, 100, 100, 300, 200);
    for (let i = -200; i < 300; i += 12) line(img, 100 + i, 300, 100 + i + 200, 100, 2, 0);
    expect(detectStallShapes(img).length).toBeLessThan(3);
  });

  it("drops a coloured zone covering a large part of the image", () => {
    const img = blank(800, 500);
    filledGrid(img, 4, 1);
    fillRect(img, 60, 200, 700, 250, [220, 200, 120]);
    expect(detectStallShapes(img)).toHaveLength(4);
  });

  it("finds nothing in blank, tiny or non-rectangular drawings", () => {
    expect(detectStallShapes(blank(400, 300))).toEqual([]);
    expect(detectStallShapes(blank(4, 4))).toEqual([]);
    const img = blank(400, 300);
    for (let a = 0; a < 720; a += 1) {
      const t = (a * Math.PI) / 360;
      for (let d = 0; d < 3; d += 1) dot(img, 200 + (60 + d) * Math.cos(t), 150 + (60 + d) * Math.sin(t), 0);
    }
    expect(detectStallShapes(img)).toEqual([]);
  });
});

describe("fitToFrame", () => {
  it("places stalls where they sit in the image, contained and centred in the canvas", () => {
    const img = blank(800, 500);
    outline(img, 100, 100, 200, 100);
    const candidates = buildCandidates(detectStallShapes(img));
    // The image is 800x500; the canvas is 1600x1200, so the image scales 2x and sits 100px down.
    const { scale, stalls } = fitToFrame(candidates, 800, 500, 1600, 1200);
    expect(scale).toBe(2);
    const c = candidates[0];
    expect(stalls[0].x).toBeCloseTo((c.cx - c.width / 2) * 2, 0);
    expect(stalls[0].y).toBeCloseTo((c.cy - c.height / 2) * 2 + 100, 0);
    expect(stalls[0].x + stalls[0].width).toBeLessThanOrEqual(1600);
  });

  it("keeps stalls inside the canvas and handles empty input", () => {
    expect(fitToFrame([], 100, 100, 200, 200)).toEqual({ scale: 1, stalls: [] });
    const { stalls } = fitToFrame([{ id: "a", layer: "L", cx: 99, cy: 99, width: 40, height: 40, rotation: 0, exact: true }], 100, 100, 100, 100);
    expect(stalls[0].x + stalls[0].width).toBeLessThanOrEqual(100);
    expect(stalls[0].y + stalls[0].height).toBeLessThanOrEqual(100);
  });
});
