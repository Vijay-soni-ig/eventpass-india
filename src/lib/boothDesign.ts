import type { PublicBoothDesign } from "@/hooks/usePublicExhibitions";
import { sortByStallCode } from "@/lib/stallCodes";

/** A booth design as the exhibitor edits it; the server's rules are in server/src/lib/boothDesign.ts. */
export interface BoothDesignForm {
  wallColor: string;
  counter: "none" | "back" | "front";
  counterColor: string;
  screen: boolean;
  screenColor: string;
  screenText: string | null;
  banner: "none" | "left" | "right";
  bannerColor: string;
  bannerText: string | null;
}

export type BoothDesignStatus = "pending" | "approved" | "changes_requested";

export interface BoothDesign {
  design: BoothDesignForm;
  status: BoothDesignStatus;
  /** Goes up each time the exhibitor sends one; the organizer decides on exactly this one. */
  version: number;
  submittedAt: string;
  reviewNote: string | null;
  reviewedAt: string | null;
  /** Visitors see an approved design now, this one or the one before it. */
  inHall: boolean;
}

export const BOOTH_TEXT_LIMIT = 40;

/** StatusBadge's colour for each status, and the words for it. */
export const BOOTH_STATUS: Record<BoothDesignStatus, { tone: string; label: string }> = {
  pending: { tone: "pending", label: "Waiting for approval" },
  approved: { tone: "approved", label: "Approved" },
  changes_requested: { tone: "rejected", label: "Changes needed" },
};

/** The design as the hall draws it: nothing for what the stall does not have. */
export function drawnDesign(d: BoothDesignForm): PublicBoothDesign {
  return {
    wallColor: d.wallColor,
    ...(d.counter === "none" ? {} : { counter: { at: d.counter, color: d.counterColor } }),
    ...(d.screen ? { screen: { color: d.screenColor, text: d.screenText?.trim() || null } } : {}),
    ...(d.banner === "none" ? {} : { banner: { at: d.banner, color: d.bannerColor, text: d.bannerText?.trim() || null } }),
  };
}

export function sameDesign(a: BoothDesignForm, b: BoothDesignForm): boolean {
  return JSON.stringify(drawnDesign(a)) === JSON.stringify(drawnDesign(b));
}

/** The words on the screen and banner, for people who do not open the 3D hall. */
export function boothWords(booth: PublicBoothDesign | null | undefined): string[] {
  const words = [booth?.banner?.text, booth?.screen?.text].filter((text): text is string => !!text);
  return words.filter((text, i) => words.indexOf(text) === i);
}

const HUES: Array<[number, string]> = [[15, "red"], [45, "orange"], [70, "yellow"], [165, "green"], [195, "turquoise"], [255, "blue"], [290, "purple"], [345, "pink"], [361, "red"]];

/** A plain name for a colour such as "dark blue", for people who cannot see it. */
export function colourName(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  if (![r, g, b].every(Number.isFinite)) return "no colour";
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const light = (max + min) / 2;
  const spread = max - min;
  if (light > 0.95) return "white";
  if (light < 0.07) return "black";
  if (spread < 0.08) return light > 0.7 ? "light grey" : light < 0.35 ? "dark grey" : "grey";
  const hue = (60 * (max === r ? (g - b) / spread : max === g ? 2 + (b - r) / spread : 4 + (r - g) / spread) + 360) % 360;
  const name = HUES.find(([end]) => hue < end)![1];
  return light > 0.75 ? `light ${name}` : light < 0.3 ? `dark ${name}` : name;
}

/** What a design has, in sentences: for screen readers, and where 3D is not available. */
export function describeDesign(d: PublicBoothDesign, stall: { hasWalls: boolean; counterFits: boolean; name: string }): string[] {
  const words = (text: string | null) => (text ? `with the words “${text}”` : `with the name ${stall.name}`);
  return [
    stall.hasWalls ? `Walls: ${colourName(d.wallColor)}.` : "No walls: this stall is open on every side.",
    d.counter && stall.counterFits ? `Counter: ${colourName(d.counter.color)}, ${d.counter.at === "front" ? "at the front" : "at the back"}.` : "No counter.",
    d.screen ? `Screen: ${colourName(d.screen.color)}, ${words(d.screen.text)}.` : "No screen.",
    d.banner ? `Banner: ${colourName(d.banner.color)}, on the ${d.banner.at}, ${words(d.banner.text)}.` : "No banner.",
  ];
}

/** "Stall A1" or "Stalls A1, A2"; empty while no stall has a code. */
export function stallsLabel(stalls: Array<{ code?: string | null }>): string {
  const codes = sortByStallCode(stalls.map(({ code }) => ({ code: code ?? null }))).map((stall) => stall.code).filter(Boolean);
  return codes.length ? `${codes.length > 1 ? "Stalls" : "Stall"} ${codes.join(", ")}` : "";
}
