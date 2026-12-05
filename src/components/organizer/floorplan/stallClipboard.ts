import type { DrawnStallInput } from "@/hooks/organizer/useFloorPlanLayout";

/** One copied stall: its commercial details and its shape relative to the group's top-left corner. */
export interface ClipboardStall {
  code: string | null;
  stallType: DrawnStallInput["stallType"];
  size: string | null;
  price: number;
  width: number;
  height: number;
  rotation: number;
  /** Offset of the stall's top-left from the group's top-left. */
  dx: number;
  dy: number;
}

export interface StallClipboard {
  version: 1;
  exhibitionId: string;
  /** Top-left corner of the copied group on its plan; a paste lands offset from here. */
  origin: { x: number; y: number };
  stalls: ClipboardStall[];
}

const STORAGE_KEY = "floorplan-stall-clipboard-v1";
export const MAX_PASTE = 200;
/** Each paste lands this far down and right of the original so it does not hide it. */
export const PASTE_OFFSET = 30;

export interface CopySource {
  code: string | null;
  stallType: DrawnStallInput["stallType"] | null;
  size: string | null;
  price: number | string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/** A clipboard from the chosen stalls, or null when nothing usable was chosen. */
export function buildClipboard(exhibitionId: string, sources: CopySource[]): StallClipboard | null {
  const usable = sources.slice(0, MAX_PASTE).filter((s) => Number.isFinite(s.x) && Number.isFinite(s.y) && s.width > 0 && s.height > 0);
  if (usable.length === 0) return null;
  const left = Math.min(...usable.map((s) => s.x));
  const top = Math.min(...usable.map((s) => s.y));
  return {
    version: 1,
    exhibitionId,
    origin: { x: left, y: top },
    stalls: usable.map((s) => ({
      code: s.code,
      stallType: s.stallType ?? "standard",
      size: s.size,
      price: Number(s.price) || 0,
      width: s.width,
      height: s.height,
      rotation: s.rotation,
      dx: s.x - left,
      dy: s.y - top,
    })),
  };
}

const norm = (code: string) => code.trim().toLowerCase();

/** A stall code not in `taken`: "A-12" becomes "A-13" (or the next free number), anything else gets "-2", "-3"... */
export function uniqueCode(code: string | null, taken: Set<string>): string {
  const base = (code ?? "").trim() || "S";
  if (!taken.has(norm(base))) return base;
  const match = /^(.*?)(\d+)$/.exec(base);
  if (match) {
    const width = match[2].length;
    let n = Number(match[2]);
    for (let guard = 0; guard < 100000; guard += 1) {
      n += 1;
      const candidate = `${match[1]}${String(n).padStart(width, "0")}`;
      if (!taken.has(norm(candidate))) return candidate;
    }
  }
  for (let n = 2; n < 100000; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(norm(candidate))) return candidate;
  }
  return `${base}-${Date.now()}`;
}

/**
 * Stalls to create for a paste: the copied group shifted by `pasteCount` offsets from where it was copied, kept
 * inside the canvas, each with a fresh unique code. A stall belongs to one hall only, so pasting always makes new
 * stalls (it never moves or shares the originals). Null when the group cannot fit the canvas.
 */
export function planPaste(
  clipboard: StallClipboard,
  existingCodes: string[],
  origin: { x: number; y: number },
  canvas: { width: number; height: number },
  pasteCount = 1
): DrawnStallInput[] | null {
  const groupWidth = Math.max(...clipboard.stalls.map((s) => s.dx + s.width));
  const groupHeight = Math.max(...clipboard.stalls.map((s) => s.dy + s.height));
  if (groupWidth > canvas.width || groupHeight > canvas.height) return null;
  const x0 = Math.min(Math.max(0, origin.x + PASTE_OFFSET * pasteCount), canvas.width - groupWidth);
  const y0 = Math.min(Math.max(0, origin.y + PASTE_OFFSET * pasteCount), canvas.height - groupHeight);
  const taken = new Set(existingCodes.map(norm));
  return clipboard.stalls.map((s) => {
    const code = uniqueCode(s.code, taken);
    taken.add(norm(code));
    return {
      code,
      stallType: s.stallType,
      ...(s.size ? { size: s.size } : {}),
      price: s.price,
      x: Math.round((x0 + s.dx) * 100) / 100,
      y: Math.round((y0 + s.dy) * 100) / 100,
      width: s.width,
      height: s.height,
      rotation: s.rotation,
    };
  });
}

export function saveClipboard(clipboard: StallClipboard): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(clipboard));
  } catch {
    // Private mode or blocked storage: copy simply does not persist across a reload.
  }
}

export function loadClipboard(): StallClipboard | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StallClipboard> | null;
    if (!parsed || parsed.version !== 1 || typeof parsed.exhibitionId !== "string" || !Array.isArray(parsed.stalls) || parsed.stalls.length === 0) return null;
    const ok = parsed.stalls.every(
      (s) => s && Number.isFinite(s.width) && s.width > 0 && Number.isFinite(s.height) && s.height > 0 && Number.isFinite(s.dx) && Number.isFinite(s.dy) && Number.isFinite(s.price)
    );
    const origin = parsed.origin;
    const hasOrigin = !!origin && Number.isFinite(origin.x) && Number.isFinite(origin.y);
    return ok ? ({ ...parsed, origin: hasOrigin ? origin : { x: 0, y: 0 } } as StallClipboard) : null;
  } catch {
    return null;
  }
}
