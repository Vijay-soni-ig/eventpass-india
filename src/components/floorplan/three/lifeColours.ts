import type { PeopleLook, RoomLook } from "./hallRenderer";
import { mix, type ThemeReader } from "./themeColours";

/** The darker and the lighter of the theme's two ends, whichever theme is on. */
function ends(theme: ThemeReader) {
  const [card, ink] = [theme.token("--card"), theme.token("--foreground")];
  return card[1] < ink[1] ? { dark: card, pale: ink } : { dark: ink, pale: card };
}

/** People in the hall: clothes in quiet tones, so the stalls stay the strongest colour. */
export function peopleLook(theme: ThemeReader): PeopleLook {
  const { dark, pale } = ends(theme);
  const quiet = (name: string) => mix(mix(dark, pale, 0.45), theme.token(name), 0.45);
  return {
    clothes: [mix(dark, pale, 0.25), quiet("--info"), mix(dark, pale, 0.7), quiet("--destructive"), quiet("--success"), mix(dark, pale, 0.45), quiet("--warning")],
    legs: mix(dark, pale, 0.12),
    skin: mix(mix(mix(theme.token("--warning"), theme.token("--destructive"), 0.35), dark, 0.25), pale, 0.4),
    hair: mix(dark, pale, 0.06),
  };
}

/** The building someone walks in: grey walls, a dark ceiling with bright lamps, a carpet a little darker than the stalls. */
export function roomLook(theme: ThemeReader): RoomLook {
  const { dark, pale } = ends(theme);
  return { wall: mix(dark, pale, 0.72), ceiling: mix(dark, pale, 0.22), beam: mix(dark, pale, 0.4), lamp: mix(pale, theme.token("--warning"), 0.06), carpet: mix(dark, pale, 0.42) };
}
