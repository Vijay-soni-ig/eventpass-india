import { inApp, printHtml } from "@/lib/nativeApp";
import { compareStallCodes } from "@/lib/stallCodes";

/**
 * A print-ready version of a floor plan (for signage and exhibitor kits). It is built as a standalone HTML page
 * and opened in a new window, so the app's navigation and styles never end up on the paper; the browser's Print
 * dialog can also "Save as PDF". Every piece of text that comes from the organizer is escaped.
 */

export interface PrintStall {
  code: string | null;
  stallType: string | null;
  size: string | null;
  zone: string | null;
  price: number;
  status: "available" | "reserved" | "sold";
  exhibitorName?: string | null;
}

export interface PrintObject {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  labelVisible: boolean;
  stall: PrintStall;
}

export interface PrintElement {
  type: string;
  label: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface PrintModel {
  title: string;
  subtitle?: string;
  canvasWidth: number;
  canvasHeight: number;
  backgroundUrl?: string | null;
  backgroundOpacity?: number;
  backgroundFit?: "contain" | "cover" | "stretch";
  objects: PrintObject[];
  elements: PrintElement[];
  /** Include the exhibitor name column in the stall list (organizer copies). */
  showExhibitors?: boolean;
  generatedAt?: Date;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const num = (value: unknown, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const round = (value: number) => Math.round(value * 100) / 100;

// Print colours are fixed (light fills, dark outlines) so the map reads on paper and in greyscale.
const STATUS_FILL: Record<PrintStall["status"], string> = { available: "#dcfce7", reserved: "#fde68a", sold: "#e5e7eb" };
const STATUS_STROKE: Record<PrintStall["status"], string> = { available: "#15803d", reserved: "#b45309", sold: "#6b7280" };
const STATUS_LABEL: Record<PrintStall["status"], string> = { available: "Available", reserved: "Reserved", sold: "Sold" };

const FIT: Record<NonNullable<PrintModel["backgroundFit"]>, string> = { contain: "xMidYMid meet", cover: "xMidYMid slice", stretch: "none" };

/** Only same-origin paths and http(s) URLs may be used as the printed background. */
export function safeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function formatRupees(price: number): string {
  return `Rs ${Math.round(price).toLocaleString("en-IN")}`;
}

export function buildPrintHtml(model: PrintModel): string {
  const width = Math.max(1, num(model.canvasWidth, 1000));
  const height = Math.max(1, num(model.canvasHeight, 700));
  const landscape = width >= height;
  const background = safeImageUrl(model.backgroundUrl);
  const opacity = Math.min(1, Math.max(0.05, num(model.backgroundOpacity, 100) / 100));
  const objects = [...model.objects].sort((a, b) => num(a.zIndex) - num(b.zIndex));

  const elementSvg = model.elements
    .map((e) => {
      const x = num(e.x);
      const y = num(e.y);
      const w = num(e.width);
      const h = num(e.height);
      const transform = num(e.rotation) ? ` transform="rotate(${round(num(e.rotation))} ${round(x + w / 2)} ${round(y + h / 2)})"` : "";
      const label = e.label?.trim() ? e.label.trim() : e.type;
      const fontSize = Math.max(8, Math.min(h * 0.45, w / Math.max(4, label.length) * 1.6, 22));
      return `<g${transform}><rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" fill="#f3f4f6" stroke="#9ca3af" stroke-dasharray="4 3"/><text x="${round(x + w / 2)}" y="${round(y + h / 2)}" font-size="${round(fontSize)}" fill="#4b5563" text-anchor="middle" dominant-baseline="central">${escapeHtml(label)}</text></g>`;
    })
    .join("");

  const stallSvg = objects
    .map((o) => {
      const x = num(o.x);
      const y = num(o.y);
      const w = num(o.width);
      const h = num(o.height);
      const transform = num(o.rotation) ? ` transform="rotate(${round(num(o.rotation))} ${round(x + w / 2)} ${round(y + h / 2)})"` : "";
      const code = o.stall.code ?? "";
      const fontSize = Math.max(8, Math.min(h * 0.4, w / Math.max(3, code.length) * 1.5, 26));
      const label = o.labelVisible && code ? `<text x="${round(x + w / 2)}" y="${round(y + h / 2)}" font-size="${round(fontSize)}" font-weight="600" fill="#111827" text-anchor="middle" dominant-baseline="central">${escapeHtml(code)}</text>` : "";
      return `<g${transform}><rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="3" fill="${STATUS_FILL[o.stall.status]}" stroke="${STATUS_STROKE[o.stall.status]}" stroke-width="2"/>${label}</g>`;
    })
    .join("");

  const image = background
    ? `<image href="${escapeHtml(background)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="${FIT[model.backgroundFit ?? "contain"] ?? FIT.contain}" opacity="${opacity}"/>`
    : "";

  const counts = { available: 0, reserved: 0, sold: 0 };
  for (const o of objects) counts[o.stall.status] += 1;

  const rows = [...objects]
    .sort((a, b) => compareStallCodes(a.stall.code, b.stall.code))
    .map(
      (o) =>
        `<tr><td class="code">${escapeHtml(o.stall.code ?? "-")}</td><td>${escapeHtml(o.stall.stallType ?? "")}</td><td>${escapeHtml(o.stall.size ?? "")}</td><td>${escapeHtml(o.stall.zone ?? "")}</td><td class="num">${escapeHtml(formatRupees(o.stall.price))}</td><td>${escapeHtml(STATUS_LABEL[o.stall.status])}</td>${model.showExhibitors ? `<td>${escapeHtml(o.stall.exhibitorName ?? "")}</td>` : ""}</tr>`
    )
    .join("");

  const when = (model.generatedAt ?? new Date()).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(model.title)} floor plan</title>
<style>
  @page { size: A3 ${landscape ? "landscape" : "portrait"}; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #111827; }
  h1 { font-size: 22px; margin: 0 0 2px; }
  .sub { color: #4b5563; margin: 0 0 10px; font-size: 13px; }
  .legend { display: flex; flex-wrap: wrap; gap: 16px; margin: 0 0 10px; font-size: 12px; }
  .legend span { display: inline-flex; align-items: center; gap: 6px; }
  .swatch { width: 14px; height: 14px; border-radius: 3px; border: 2px solid; display: inline-block; }
  svg { width: 100%; height: auto; max-height: ${landscape ? "165mm" : "250mm"}; border: 1px solid #d1d5db; border-radius: 4px; background: #fff; }
  table { width: 100%; border-collapse: collapse; margin-top: 8mm; font-size: 12px; page-break-before: always; }
  th, td { text-align: left; padding: 4px 8px; border-bottom: 1px solid #e5e7eb; }
  th { background: #f3f4f6; }
  td.num { text-align: right; white-space: nowrap; }
  td.code { font-family: ui-monospace, Menlo, Consolas, monospace; font-weight: 600; }
  tr { page-break-inside: avoid; }
  .foot { margin-top: 6px; color: #6b7280; font-size: 11px; }
  @media screen { body { padding: 16px; } }
</style>
</head>
<body>
<h1>${escapeHtml(model.title)}</h1>
<p class="sub">${escapeHtml(model.subtitle ?? "")}</p>
<div class="legend">
  <span><i class="swatch" style="background:${STATUS_FILL.available};border-color:${STATUS_STROKE.available}"></i>Available (${counts.available})</span>
  <span><i class="swatch" style="background:${STATUS_FILL.reserved};border-color:${STATUS_STROKE.reserved}"></i>Reserved (${counts.reserved})</span>
  <span><i class="swatch" style="background:${STATUS_FILL.sold};border-color:${STATUS_STROKE.sold}"></i>Sold (${counts.sold})</span>
</div>
<svg viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Floor plan of ${escapeHtml(model.title)}">
${image}${elementSvg}${stallSvg}
</svg>
<p class="foot">Printed ${escapeHtml(when)}. Availability changes; check the website for the latest.</p>
<table>
  <thead><tr><th>Stall</th><th>Type</th><th>Size</th><th>Zone</th><th>Price</th><th>Status</th>${model.showExhibitors ? "<th>Exhibitor</th>" : ""}</tr></thead>
  <tbody>${rows}</tbody>
</table>
</body>
</html>`;
}

/**
 * Opens a window to print from, in the press that asked for it (later the browser would block it); `print` fills it in
 * and starts printing once its images have loaded. Null when the browser blocked the window (the caller should tell
 * the user to allow pop-ups).
 */
export function startPrintWindow(): { print: (html: string) => void; close: () => void } | null {
  if (inApp) return { print: printHtml, close: () => undefined };
  const win = window.open("", "_blank");
  if (!win) return null;
  return {
    close: () => win.close(),
    print: (html) => {
      win.document.open();
      win.document.write(html);
      win.document.close();
      let printed = false;
      const run = () => {
        if (printed) return;
        printed = true;
        win.focus();
        win.print();
      };
      win.addEventListener("load", run);
      // A cached or image-less page may already be loaded, and a slow image should not block printing forever.
      setTimeout(run, 1500);
    },
  };
}

/** Opens the printable plan in a new window and starts printing. Returns false when the browser blocked the window. */
export function openPrintWindow(model: PrintModel): boolean {
  const page = startPrintWindow();
  page?.print(buildPrintHtml(model));
  return !!page;
}
