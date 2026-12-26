import type { PublicBoothDesign } from "@/hooks/usePublicExhibitions";
import type { BoothDesignLook } from "./hallRenderer";
import { parseHex, readableOn, type RGB, type ThemeReader } from "./themeColours";

/** An exhibitor's booth design in the colours the hall is drawn with; words left out become the company name. */
export function boothDesignLook(booth: PublicBoothDesign, who: { name: string; logoUrl: string | null }, theme: ThemeReader): { wall: RGB; design: BoothDesignLook } {
  const plate = theme.token("--card");
  const ink = theme.token("--foreground");
  const colour = (hex: string) => parseHex(hex) ?? plate;
  const panel = (hex: string, text: string | null) => ({ text: text ?? who.name, logoUrl: who.logoUrl, background: colour(hex), foreground: readableOn(colour(hex), plate, ink), plate });
  return {
    wall: colour(booth.wallColor),
    design: {
      counter: booth.counter ? { at: booth.counter.at, colour: colour(booth.counter.color) } : null,
      screen: booth.screen ? { colour: colour(booth.screen.color), panel: panel(booth.screen.color, booth.screen.text) } : null,
      banner: booth.banner ? { at: booth.banner.at, colour: colour(booth.banner.color), panel: panel(booth.banner.color, booth.banner.text) } : null,
    },
  };
}
