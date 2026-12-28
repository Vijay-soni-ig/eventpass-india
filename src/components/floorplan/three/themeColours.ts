/**
 * WebGL cannot use CSS classes or custom properties, so the 3D hall asks the browser what a theme token or a
 * shared class resolves to right now (brand, light or dark) and paints with that. Nothing here holds a colour of
 * its own: every value comes from the stylesheet.
 */

export type RGB = [number, number, number];

export interface ResolvedColour {
  rgb: RGB;
  alpha: number;
}

/** Parses what getComputedStyle returns: rgb or rgba, with commas or with spaces and a slash before the alpha. Channels 0..1. */
export function parseCssColour(value: string): ResolvedColour | null {
  const match = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/i.exec(value);
  if (!match) return null;
  const rawAlpha = match[4];
  const alpha = rawAlpha === undefined ? 1 : rawAlpha.endsWith("%") ? Number(rawAlpha.slice(0, -1)) / 100 : Number(rawAlpha);
  return { rgb: [Number(match[1]) / 255, Number(match[2]) / 255, Number(match[3]) / 255], alpha };
}

/** A six- or three-digit hex colour (an exhibitor's brand colour) as channels 0..1; null for anything else. */
export function parseHex(value: string | null | undefined): RGB | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((value ?? "").trim());
  if (!match) return null;
  const hex = match[1].length === 3 ? match[1].split("").map((c) => c + c).join("") : match[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as RGB;
}

/** Channels 0..1 as the six-digit code a colour field takes. */
export const toHex = (colour: RGB) => `#${colour.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;

/** `t` of the way from a to b. */
export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** A translucent colour as it looks laid over `under`. */
export function flatten(colour: ResolvedColour, under: RGB): RGB {
  return mix(under, colour.rgb, colour.alpha);
}

/** How light a colour looks (WCAG relative luminance). */
function luminance(c: RGB): number {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Whichever of two text colours stands out more on `ground`. */
export function readableOn(ground: RGB, a: RGB, b: RGB): RGB {
  const contrast = (c: RGB) => {
    const [x, y] = [luminance(c), luminance(ground)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  return contrast(a) >= contrast(b) ? a : b;
}

export interface ThemeReader {
  /** A theme token such as "--success", optionally at a strength, as an opaque colour over the card surface. */
  token(name: string, alpha?: number): RGB;
  /** Fill and edge colours of a shared class string (e.g. an element type's box classes), over the card surface. */
  classColours(className: string): { fill: RGB; edge: RGB; text: RGB };
  /** The font the page body uses, for text drawn onto textures. */
  fontFamily: string;
  dispose(): void;
}

const FALLBACK: RGB = [0.5, 0.5, 0.5];

/** Reads colours inside `host`, so whatever theme class wraps the page (e.g. dark) applies. */
export function createThemeReader(host: HTMLElement = document.body): ThemeReader {
  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  // In a high-contrast mode the browser would answer with its own colours, and the whole hall would be black.
  // For people who switched motion off every change of colour is a transition (a very short one, see index.css), during
  // which the browser still answers with the old colour: without this, their whole hall would be white.
  probe.style.cssText = "transition:none !important;forced-color-adjust:none;position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden";
  host.appendChild(probe);
  const cache = new Map<string, RGB>();

  const resolve = (css: string): ResolvedColour | null => {
    probe.style.color = "";
    probe.style.color = css;
    return parseCssColour(getComputedStyle(probe).color);
  };
  const card = resolve("hsl(var(--card))")?.rgb ?? [1, 1, 1];

  return {
    token(name, alpha = 1) {
      const key = `${name}/${alpha}`;
      const hit = cache.get(key);
      if (hit) return hit;
      const colour = resolve(`hsl(var(${name}))`);
      const rgb = colour ? mix(card, colour.rgb, alpha) : FALLBACK;
      cache.set(key, rgb);
      return rgb;
    },
    classColours(className) {
      const el = document.createElement("span");
      el.className = className;
      el.style.cssText = "transition:none !important";
      probe.appendChild(el);
      const style = getComputedStyle(el);
      const fill = parseCssColour(style.backgroundColor);
      const edge = parseCssColour(style.borderTopColor);
      const text = parseCssColour(style.color);
      el.remove();
      const fillRgb = fill && fill.alpha > 0 ? flatten(fill, card) : card;
      const edgeRgb = edge && edge.alpha > 0 && style.borderTopStyle !== "none" ? flatten(edge, card) : fillRgb;
      return { fill: fillRgb, edge: edgeRgb, text: text ? flatten(text, fillRgb) : edgeRgb };
    },
    fontFamily: getComputedStyle(host).fontFamily || "sans-serif",
    dispose() {
      probe.remove();
    },
  };
}
