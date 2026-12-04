import { describe, expect, it } from "vitest";
import { buildPrintHtml, escapeHtml, safeImageUrl, type PrintModel, type PrintObject } from "./printFloorPlan";

const object = (over: Partial<PrintObject> & { code?: string | null; status?: "available" | "reserved" | "sold" } = {}): PrintObject => ({
  x: 10,
  y: 20,
  width: 100,
  height: 60,
  rotation: 0,
  zIndex: 0,
  labelVisible: true,
  stall: { code: over.code === undefined ? "A-1" : over.code, stallType: "corner", size: "3 x 3 m", zone: "Entrance", price: 12500, status: over.status ?? "available", exhibitorName: "Acme" },
  ...over,
});

const model = (over: Partial<PrintModel> = {}): PrintModel => ({
  title: "Tech Expo",
  subtitle: "Hall A",
  canvasWidth: 1000,
  canvasHeight: 700,
  objects: [object()],
  elements: [],
  generatedAt: new Date("2026-06-01T10:00:00Z"),
  ...over,
});

describe("escapeHtml", () => {
  it("escapes the characters that break out of HTML", () => {
    expect(escapeHtml(`<script>alert("x")</script> & 'q'`)).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;");
    expect(escapeHtml(null)).toBe("");
  });
});

describe("safeImageUrl", () => {
  it("allows same-origin paths and http(s) only", () => {
    expect(safeImageUrl("/uploads/floor-plans/a.png")).toBe("/uploads/floor-plans/a.png");
    expect(safeImageUrl("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
    expect(safeImageUrl("javascript:alert(1)")).toBeNull();
    expect(safeImageUrl("data:image/svg+xml;base64,AAAA")).toBeNull();
    expect(safeImageUrl("//evil.example/x.png")).toBeNull();
    expect(safeImageUrl("")).toBeNull();
    expect(safeImageUrl(null)).toBeNull();
  });
});

describe("buildPrintHtml", () => {
  it("never lets organizer text become markup", () => {
    const evil = `<img src=x onerror=alert(1)>`;
    const html = buildPrintHtml(
      model({
        title: evil,
        subtitle: evil,
        objects: [object({ code: evil })],
        elements: [{ type: "label", label: evil, x: 0, y: 0, width: 100, height: 30, rotation: 0 }],
        showExhibitors: true,
      })
    );
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("onerror=alert(1)>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("draws every stall with its status colour, a legend with counts and a stall list", () => {
    const html = buildPrintHtml(
      model({ objects: [object({ code: "B-2", status: "sold" }), object({ code: "A-1", status: "available" }), object({ code: "A-10", status: "reserved" })] })
    );
    expect(html).toContain("Available (1)");
    expect(html).toContain("Reserved (1)");
    expect(html).toContain("Sold (1)");
    expect(html).toContain("#dcfce7");
    // The list is in natural code order: A-1, A-10, B-2.
    const cell = (code: string) => html.indexOf(`<td class="code">${code}</td>`);
    expect(cell("A-1")).toBeGreaterThan(-1);
    expect(cell("A-1")).toBeLessThan(cell("A-10"));
    expect(cell("A-10")).toBeLessThan(cell("B-2"));
    expect(html).toContain("Rs 12,500");
  });

  it("rotates rotated stalls and hides labels that are switched off", () => {
    const html = buildPrintHtml(model({ objects: [object({ rotation: 90, labelVisible: false, code: "ZZ" })] }));
    expect(html).toContain('transform="rotate(90 60 50)"');
    expect(html).not.toContain(">ZZ</text>");
  });

  it("includes the exhibitor column only for organizer copies", () => {
    expect(buildPrintHtml(model())).not.toContain("<th>Exhibitor</th>");
    const html = buildPrintHtml(model({ showExhibitors: true }));
    expect(html).toContain("<th>Exhibitor</th>");
    expect(html).toContain("<td>Acme</td>");
  });

  it("uses a safe background and fit mode, and skips an unsafe one", () => {
    const withImage = buildPrintHtml(model({ backgroundUrl: "/uploads/floor-plans/a.png", backgroundFit: "cover", backgroundOpacity: 40 }));
    expect(withImage).toContain('href="/uploads/floor-plans/a.png"');
    expect(withImage).toContain('preserveAspectRatio="xMidYMid slice"');
    expect(withImage).toContain('opacity="0.4"');
    expect(buildPrintHtml(model({ backgroundUrl: "javascript:alert(1)" }))).not.toContain("<image");
  });

  it("picks paper orientation from the plan's shape", () => {
    expect(buildPrintHtml(model({ canvasWidth: 1000, canvasHeight: 700 }))).toContain("A3 landscape");
    expect(buildPrintHtml(model({ canvasWidth: 600, canvasHeight: 900 }))).toContain("A3 portrait");
  });
});
