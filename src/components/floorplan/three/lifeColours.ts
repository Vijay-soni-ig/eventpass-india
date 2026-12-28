import type { PeopleLook, RoomLook } from "./hallRenderer";
import { mix, type RGB, type ThemeReader } from "./themeColours";

/** The darker and the lighter of the theme's two ends, whichever theme is on. */
function ends(theme: ThemeReader) {
  const [card, ink] = [theme.token("--card"), theme.token("--foreground")];
  return card[1] < ink[1] ? { dark: card, pale: ink } : { dark: ink, pale: card };
}

/**
 * How a surface looks with the lamps on. The dark theme's own card colour is nearly black, and walls, floors and
 * people in it would run into each other; in the light theme nothing changes.
 */
export function lampLit(theme: ThemeReader): (surface: RGB) => RGB {
  const { pale } = ends(theme);
  return theme.token("--card")[1] > theme.token("--foreground")[1] ? (surface) => surface : (surface) => mix(surface, pale, 0.36);
}

/** People in the hall: clothes in quiet tones, so the stalls stay the strongest colour. */
export function peopleLook(theme: ThemeReader): PeopleLook {
  const { dark, pale } = ends(theme);
  const quiet = (name: string) => mix(mix(dark, pale, 0.45), theme.token(name), 0.45);
  const skin = mix(mix(mix(theme.token("--warning"), theme.token("--destructive"), 0.35), dark, 0.25), pale, 0.4);
  const ink = mix(dark, pale, 0.06);
  return {
    clothes: [mix(dark, pale, 0.25), quiet("--info"), mix(dark, pale, 0.7), quiet("--destructive"), quiet("--success"), mix(dark, pale, 0.45), quiet("--warning")],
    legs: [mix(dark, pale, 0.12), mix(dark, pale, 0.3), mix(mix(dark, pale, 0.2), theme.token("--info"), 0.25), mix(mix(dark, pale, 0.62), theme.token("--warning"), 0.18)],
    skin: [skin, mix(skin, dark, 0.22), mix(skin, dark, 0.4), mix(skin, pale, 0.18)],
    hair: [ink, ink, mix(ink, skin, 0.18), ink, mix(ink, skin, 0.1), ink, ink, mix(dark, pale, 0.5)],
  };
}

/** What the hall is made of, and the building someone walks in: grey walls, a dark ceiling with bright lamps, a carpet a little darker than the stalls. */
export function roomLook(theme: ThemeReader): RoomLook {
  const { dark, pale } = ends(theme);
  const things = {
    metal: mix(dark, pale, 0.68),
    wood: mix(mix(theme.token("--warning"), dark, 0.32), pale, 0.45),
    leaf: mix(mix(theme.token("--success"), dark, 0.38), pale, 0.08),
    dark: mix(dark, pale, 0.14),
    pale: mix(dark, pale, 0.93),
    seat: mix(mix(dark, pale, 0.3), theme.token("--info"), 0.3),
  };
  return { things, wall: mix(dark, pale, 0.72), ceiling: mix(dark, pale, 0.22), beam: mix(dark, pale, 0.4), lamp: mix(pale, theme.token("--warning"), 0.06), carpet: mix(dark, pale, 0.42) };
}
