import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FloorPlanBackground } from "./FloorPlanBackground";

const render = (props: Parameters<typeof FloorPlanBackground>[0]) => renderToStaticMarkup(createElement(FloorPlanBackground, props));

describe("FloorPlanBackground", () => {
  it("renders nothing without an image", () => {
    expect(render({ url: null })).toBe("");
  });

  it("is untouched by default and sits behind stalls", () => {
    const html = render({ url: "/uploads/floor-plans/a.png" });
    expect(html).toContain("opacity:1");
    expect(html).not.toContain("filter");
    expect(html).toContain("background-size:contain");
    expect(html).toContain("pointer-events-none");
    expect(html).toContain("z-index:-100001");
  });

  it("applies opacity, brightness and fit", () => {
    const html = render({ url: "/x.png", opacity: 40, brightness: 130, fit: "stretch" });
    expect(html).toContain("opacity:0.4");
    expect(html).toContain("brightness(1.3)");
    expect(html).toContain("background-size:100% 100%");
  });

  it("clamps out-of-range values", () => {
    const html = render({ url: "/x.png", opacity: 0, brightness: 999 });
    expect(html).toContain("opacity:0.05");
    expect(html).toContain("brightness(1.6)");
  });
});
