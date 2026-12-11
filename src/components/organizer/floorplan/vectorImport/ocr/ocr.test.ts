import { describe, expect, it } from "vitest";
import { chooseCodes, cleanOcrText, isWordRead, shapeOf, type OcrRead } from "./normalize";
import { cropStall, rotateQuarter, toOcrBitmap, type GrayImage } from "./prepare";
import { readStallLabels } from "./readStallLabels";
import type { RasterImage } from "../rasterDetect";
import type { Point, ShapeEntity } from "../types";

function image(width: number, height: number, paint: (x: number, y: number) => number): RasterImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = paint(x, y);
      const p = (y * width + x) * 4;
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

const box = (x: number, y: number, w: number, h: number): Point[] => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];

describe("cleanOcrText", () => {
  it("upper-cases, drops noise and trims separators", () => {
    expect(cleanOcrText(" a-12 \n")).toBe("A-12");
    expect(cleanOcrText("[B7]")).toBe("B7");
    expect(cleanOcrText("--A--12--")).toBe("A-12");
    expect(cleanOcrText("1 0 4")).toBe("104");
    expect(cleanOcrText("|2")).toBe("12");
  });
  it("returns nothing for pure noise", () => {
    expect(cleanOcrText("~ ' ,")).toBe("");
  });
});

describe("chooseCodes: stray marks", () => {
  it("drops a lone letter but keeps digits", () => {
    const codes = chooseCodes(new Map([["a", { text: "X", confidence: 90 }], ["b", { text: "7", confidence: 90 }], ["c", { text: "A3", confidence: 90 }]]));
    expect(codes.has("a")).toBe(false);
    expect(codes.get("b")).toBe("7");
    expect(codes.get("c")).toBe("A3");
  });
});

describe("shapeOf", () => {
  it("describes the numbering style", () => {
    expect(shapeOf("A-12")).toBe("A-99");
    expect(shapeOf("104")).toBe("999");
  });
});

describe("chooseCodes", () => {
  const read = (text: string, confidence: number): OcrRead => ({ text, confidence });

  it("keeps confident reads as they are", () => {
    const codes = chooseCodes(new Map([["a", read("A-12", 90)], ["b", read("A-13", 88)]]));
    expect(codes.get("a")).toBe("A-12");
    expect(codes.get("b")).toBe("A-13");
  });

  it("repairs look-alike characters to the plan's numbering style", () => {
    const codes = chooseCodes(
      new Map([
        ["a", read("101", 95)],
        ["b", read("102", 94)],
        ["c", read("1O3", 60)],
        ["d", read("I04", 55)],
        ["e", read("1OS", 52)],
      ])
    );
    expect(codes.get("c")).toBe("103");
    expect(codes.get("d")).toBe("104");
    expect(codes.get("e")).toBe("105");
  });

  it("repairs digits that should be letters in a lettered style", () => {
    const codes = chooseCodes(
      new Map([
        ["a", read("B-12", 92)],
        ["b", read("B-14", 91)],
        ["c", read("8-13", 58)],
      ])
    );
    expect(codes.get("c")).toBe("B-13");
  });

  it("drops low-confidence reads and noise", () => {
    const codes = chooseCodes(new Map([["a", read("12", 20)], ["b", read("~~", 99)], ["c", read("", 90)], ["d", read("A-1", 90)], ["e", null]]));
    expect(Array.from(codes.keys())).toEqual(["d"]);
  });

  it("drops over-long reads", () => {
    expect(chooseCodes(new Map([["a", read("ABCDEFGHIJKLMNOP", 99)]])).size).toBe(0);
  });

  it("does not invent a style from a single read", () => {
    const codes = chooseCodes(new Map([["a", read("A-12", 90)], ["b", read("7", 50)]]));
    expect(codes.get("b")).toBe("7");
  });
});

describe("cropStall / toOcrBitmap", () => {
  // 200x100 white page; a 40x20 black block of "writing" in the middle of the stall at (20,10)-(180,90).
  const page = image(200, 100, (x, y) => (x >= 80 && x < 120 && y >= 40 && y < 60 ? 0 : 255));
  const stall = box(20, 10, 160, 80);

  it("cuts out the stall interior and produces dark writing on white", () => {
    const crop = cropStall(page, stall);
    expect(crop).not.toBeNull();
    const bitmap = toOcrBitmap(crop as GrayImage);
    expect(bitmap).not.toBeNull();
    const pixels = (bitmap as NonNullable<typeof bitmap>).data;
    let dark = 0;
    let white = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 60) dark += 1;
      else if (pixels[i] === 255) white += 1;
    }
    expect(dark).toBeGreaterThan(50);
    expect(white).toBeGreaterThan(dark);
  });

  it("keeps only the largest line of lettering, so a number is not read together with a small area line", () => {
    const gray = (paint: (x: number, y: number) => boolean): GrayImage => {
      const data = new Uint8Array(120 * 120).fill(255);
      for (let y = 0; y < 120; y += 1) for (let x = 0; x < 120; x += 1) if (paint(x, y)) data[y * 120 + x] = 0;
      return { width: 120, height: 120, data };
    };
    const big = (x: number, y: number) => x >= 40 && x < 80 && y >= 20 && y < 60; // 40 tall
    const small = (x: number, y: number) => x >= 30 && x < 90 && y >= 80 && y < 92; // 12 tall, wider
    const both = toOcrBitmap(gray((x, y) => big(x, y) || small(x, y)), 40) as NonNullable<ReturnType<typeof toOcrBitmap>>;
    const alone = toOcrBitmap(gray(big), 40) as NonNullable<ReturnType<typeof toOcrBitmap>>;
    expect(both.width).toBe(alone.width);
    expect(both.height).toBe(alone.height);
  });

  it("ignores an outline that runs the length of the crop", () => {
    const gray: GrayImage = { width: 120, height: 120, data: new Uint8Array(120 * 120).fill(255) };
    for (let y = 0; y < 120; y += 1) gray.data[y * 120 + 2] = 0; // left outline
    for (let y = 40; y < 80; y += 1) for (let x = 50; x < 70; x += 1) gray.data[y * 120 + x] = 0; // the number
    const bitmap = toOcrBitmap(gray, 40) as NonNullable<ReturnType<typeof toOcrBitmap>>;
    expect(bitmap.height).toBe(40 + 28);
  });

  it("treats an empty stall as blank", () => {
    const blank = image(200, 100, () => 255);
    const crop = cropStall(blank, stall) as GrayImage;
    expect(toOcrBitmap(crop)).toBeNull();
  });

  it("reads light writing on a dark block the same way", () => {
    const dark = image(200, 100, (x, y) => (x >= 80 && x < 120 && y >= 40 && y < 60 ? 255 : 40));
    const crop = cropStall(dark, stall) as GrayImage;
    const bitmap = toOcrBitmap(crop);
    expect(bitmap).not.toBeNull();
    const pixels = (bitmap as NonNullable<typeof bitmap>).data;
    let dark2 = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 60) dark2 += 1;
    // The writing (the minority) is what ends up dark.
    expect(dark2).toBeLessThan(pixels.length / 4 / 2);
    expect(dark2).toBeGreaterThan(20);
  });

  it("refuses crops too small to hold writing", () => {
    expect(cropStall(page, box(10, 10, 5, 5))).toBeNull();
    expect(cropStall(page, [[0, 0]])).toBeNull();
  });

  it("straightens a tilted stall", () => {
    // A stall rotated 90 degrees: u runs down the page, v runs left.
    const tilted: Point[] = [
      [150, 10],
      [150, 90],
      [70, 90],
      [70, 10],
    ];
    const crop = cropStall(page, tilted);
    expect(crop).not.toBeNull();
    expect((crop as GrayImage).width).toBeGreaterThan(0);
  });

  it("rotates a quarter turn", () => {
    const g: GrayImage = { width: 3, height: 2, data: new Uint8Array([1, 2, 3, 4, 5, 6]) };
    const r = rotateQuarter(g);
    expect(r.width).toBe(2);
    expect(r.height).toBe(3);
    // Clockwise: first column (1,4) becomes the top row read right-to-left: 4,1.
    expect(Array.from(r.data)).toEqual([4, 1, 5, 2, 6, 3]);
  });
});

describe("readStallLabels", () => {
  // Three stalls side by side; the first two have writing, the third is empty.
  const writing = (cx: number, cy: number) => (x: number, y: number) => Math.abs(x - cx) < 14 && Math.abs(y - cy) < 7;
  const stalls = [box(10, 10, 90, 60), box(110, 10, 90, 60), box(210, 10, 90, 60)];
  const marks = [writing(55, 40), writing(155, 40)];
  const page = image(320, 80, (x, y) => (marks.some((m) => m(x, y)) ? 0 : 255));
  const shapes: ShapeEntity[] = stalls.map((points) => ({ kind: "shape", points, layer: "(image)" }));

  it("reads each stall on its own and positions the label at its centre", async () => {
    // The fake recogniser answers in the order stalls are processed (sequential), by position in the crop's queue.
    const answers = ["A-1", "A-2"];
    let call = 0;
    const progress: number[] = [];
    const result = await readStallLabels(page, shapes, {
      concurrency: 1,
      recognize: async () => ({ text: answers[call++], confidence: 90 }),
      onProgress: (done) => progress.push(done),
    });
    expect(result.total).toBe(3);
    expect(result.blank).toBe(1);
    expect(result.labels.map((l) => l.text)).toEqual(["A-1", "A-2"]);
    expect(result.labels[0]).toMatchObject({ kind: "text", x: 55, y: 40, layer: "(ocr)" });
    expect(result.labels[1]).toMatchObject({ x: 155, y: 40 });
    expect(result.unreadable).toBe(0);
    expect(progress[progress.length - 1]).toBe(3);
  });

  it("counts unreadable stalls and survives a failing read", async () => {
    let call = 0;
    const result = await readStallLabels(page, shapes, {
      concurrency: 1,
      recognize: async () => {
        call += 1;
        if (call === 1) throw new Error("bad crop");
        return { text: "7", confidence: 90 };
      },
    });
    expect(result.labels).toHaveLength(1);
    expect(result.unreadable).toBe(1);
    expect(result.blank).toBe(1);
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    const run = readStallLabels(page, shapes, {
      concurrency: 1,
      signal: controller.signal,
      recognize: async () => {
        controller.abort();
        return { text: "1", confidence: 90 };
      },
    });
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("isWordRead", () => {
  it("recognises plain words, not numbers or short codes", () => {
    expect(isWordRead({ text: "REFRESHMENT5", confidence: 80 })).toBe(true);
    expect(isWordRead({ text: "Catering", confidence: 90 })).toBe(true);
    expect(isWordRead({ text: "PARALLEL SESSIONS", confidence: 80 })).toBe(true);
    expect(isWordRead({ text: "A12", confidence: 90 })).toBe(false);
    expect(isWordRead({ text: "SR3", confidence: 90 })).toBe(false);
    expect(isWordRead({ text: "B7", confidence: 90 })).toBe(false);
    expect(isWordRead({ text: "Catering", confidence: 30 })).toBe(false);
    expect(isWordRead(null)).toBe(false);
  });
});

describe("readStallLabels: words in boxes", () => {
  const cols = 7;
  const stalls = Array.from({ length: cols }, (_, i) => box(10 + i * 100, 10, 90, 60));
  const marks = stalls.map((_, i) => (x: number, y: number) => Math.abs(x - (55 + i * 100)) < 14 && Math.abs(y - 40) < 7);
  const page = image(10 + cols * 100, 80, (x, y) => (marks.some((m) => m(x, y)) ? 0 : 255));
  const shapes: ShapeEntity[] = stalls.map((points) => ({ kind: "shape", points, layer: "(image)" }));
  const run = (answers: string[]) => {
    let call = 0;
    return readStallLabels(page, shapes, { concurrency: 1, recognize: async () => ({ text: answers[call++], confidence: 90 }) });
  };

  it("sets words aside when most stalls carry numbers", async () => {
    const result = await run(["1", "2", "3", "4", "5", "6", "Catering"]);
    expect(result.labels.map((l) => l.text)).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(result.notStalls).toHaveLength(1);
    expect(result.notStalls[0]).toMatchObject({ x: 655, y: 40 });
  });

  it("also sets aside boxes filled with a colour none of the numbered stalls has", async () => {
    const tinted = image(10 + cols * 100, 80, (x, y) => (marks.some((m) => m(x, y)) ? 0 : x > 610 ? 140 : 255));
    let call = 0;
    const answers = ["1", "2", "3", "4", "5", "6", ""];
    const result = await readStallLabels(tinted, shapes, { concurrency: 1, recognize: async () => ({ text: answers[call++], confidence: 90 }) });
    expect(result.labels).toHaveLength(6);
    expect(result.notStalls).toHaveLength(1);
    expect(result.notStalls[0]).toMatchObject({ x: 655, y: 40 });
  });

  it("keeps named stalls when words are not the exception", async () => {
    const result = await run(["Acme", "Globex", "Initech", "Umbrella", "Hooli", "Stark", "5"]);
    expect(result.notStalls).toHaveLength(0);
    expect(result.labels).toHaveLength(7);
  });
});

describe("readStallLabels: numbers beside empty boxes", () => {
  // Two empty boxes, each with its number written to the left of it (outside the box).
  const empty = [box(120, 10, 40, 60), box(120, 110, 40, 60)];
  const marks = [(x: number, y: number) => x >= 85 && x < 105 && y >= 33 && y < 47, (x: number, y: number) => x >= 85 && x < 105 && y >= 133 && y < 147];
  const page = image(200, 180, (x, y) => (marks.some((m) => m(x, y)) ? 0 : 255));
  const shapes: ShapeEntity[] = empty.map((points) => ({ kind: "shape", points, layer: "(image)" }));

  it("reads a number printed outside an empty box and gives it to that box", async () => {
    let call = 0;
    const answers = ["12", "13"];
    const result = await readStallLabels(page, shapes, { concurrency: 1, recognize: async () => ({ text: answers[Math.floor(call++ / 1) % 2], confidence: 95 }) });
    expect(result.labels.map((l) => l.text).sort()).toEqual(["12", "13"]);
    expect(result.blank).toBe(0);
    expect(result.labels.find((l) => l.text === "12")).toMatchObject({ x: 140, y: 40 });
  });

  it("ignores the same number seen beside several boxes (a note, not a stall number)", async () => {
    const result = await readStallLabels(page, shapes, { concurrency: 1, recognize: async () => ({ text: "8", confidence: 95 }) });
    expect(result.labels).toHaveLength(0);
  });

  it("ignores words and unsure reads", async () => {
    const result = await readStallLabels(page, shapes, { concurrency: 1, recognize: async () => ({ text: "BAR", confidence: 95 }) });
    expect(result.labels).toHaveLength(0);
    const unsure = await readStallLabels(page, shapes, { concurrency: 1, recognize: async () => ({ text: "5", confidence: 60 }) });
    expect(unsure.labels).toHaveLength(0);
  });
});
