import { describe, expect, it } from "vitest";
import { BANNER_MAX_BYTES, bannerFileProblem, bannerSizeProblem } from "./bannerImage";

describe("bannerFileProblem", () => {
  it("accepts the three picture types under the size limit", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp"]) expect(bannerFileProblem({ type, size: 1_000_000 })).toBeNull();
  });
  it("refuses other types, empty files and oversized files", () => {
    expect(bannerFileProblem({ type: "image/gif", size: 1000 })).toMatch(/JPG, PNG or WebP/);
    expect(bannerFileProblem({ type: "application/pdf", size: 1000 })).toMatch(/JPG, PNG or WebP/);
    expect(bannerFileProblem({ type: "image/png", size: BANNER_MAX_BYTES + 1 })).toMatch(/too large/);
    expect(bannerFileProblem({ type: "image/png", size: 0 })).toMatch(/empty/);
  });
});

describe("bannerSizeProblem", () => {
  it("accepts the recommended size and shapes around it", () => {
    expect(bannerSizeProblem(1920, 720)).toBeNull();
    expect(bannerSizeProblem(2400, 900)).toBeNull();
    expect(bannerSizeProblem(1600, 900)).toBeNull(); // 16:9
    expect(bannerSizeProblem(1200, 400)).toBeNull(); // 3:1
  });
  it("refuses small, tall and thin pictures with a useful message", () => {
    expect(bannerSizeProblem(800, 300)).toMatch(/at least 1200 px/);
    expect(bannerSizeProblem(1400, 1400)).toMatch(/too tall/);
    expect(bannerSizeProblem(2400, 400)).toMatch(/too thin/);
    expect(bannerSizeProblem(0, 0)).toMatch(/couldn't read/);
  });
});
