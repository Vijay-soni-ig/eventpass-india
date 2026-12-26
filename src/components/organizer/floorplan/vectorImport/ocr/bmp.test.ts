import { describe, expect, it } from "vitest";
import { toBmp } from "./bmp";

describe("toBmp", () => {
  it("writes a 24-bit BMP: blue-green-red pixels, bottom row first, rows padded to four bytes", () => {
    // Top row red, green; bottom row blue, white.
    const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);
    const bmp = toBmp({ width: 2, height: 2, data });
    const view = new DataView(bmp.buffer);
    expect(String.fromCharCode(bmp[0], bmp[1])).toBe("BM");
    expect(view.getUint32(2, true)).toBe(54 + 16);
    expect([view.getInt32(18, true), view.getInt32(22, true), view.getUint16(28, true)]).toEqual([2, 2, 24]);
    expect(Array.from(bmp.slice(54, 62))).toEqual([255, 0, 0, 255, 255, 255, 0, 0]);
    expect(Array.from(bmp.slice(62, 70))).toEqual([0, 0, 255, 0, 255, 0, 0, 0]);
  });
});
