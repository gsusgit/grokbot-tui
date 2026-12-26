import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Colors used to paint the user's message block. */
export type UserBlockTheme = {
  /** Ink backgroundColor: "#rrggbb" from the Omarchy theme, or an ANSI name as fallback. */
  background: string;
  /** Subtle prompt fill, a slight shift of the page background, distinct from the user-message background. */
  promptBackground: string;
  /** Soft border around the transparent prompt. Omarchy muted, or gray. */
  promptBorder: string;
  /** Color of the user's sender bar. */
  accent: string;
  mode: "light" | "dark" | "unknown";
  source: "omarchy" | "fallback";
};

export const FALLBACK_USER_BLOCK: UserBlockTheme = {
  background: "blackBright",
  promptBackground: "black",
  promptBorder: "gray",
  accent: "cyan",
  mode: "unknown",
  source: "fallback",
};

type Rgb = [number, number, number];

/** Minimal TOML reader for flat `key = "value"` lines (all colors.toml needs). */
export function parseColorsToml(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("[")) continue;
    const m = /^([A-Za-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s#]+))/.exec(line);
    if (!m) continue;
    out[m[1]!] = (m[2] ?? m[3] ?? m[4] ?? "").trim();
  }
  return out;
}

function hexToRgb(value: string | undefined): Rgb | null {
  if (!value) return null;
  const m = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: Rgb): string {
  return "#" + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
}

function luminance([r, g, b]: Rgb): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function differs(candidate: Rgb | null, background: Rgb): candidate is Rgb {
  if (!candidate) return false;
  const d = Math.abs(candidate[0] - background[0]) + Math.abs(candidate[1] - background[1]) + Math.abs(candidate[2] - background[2]);
  return d >= 6;
}

/** Pick the user-block colors from parsed colors.toml values. */
export function userBlockFromColors(colors: Record<string, string>): UserBlockTheme {
  const background = hexToRgb(colors.background);
  const accentHex = hexToRgb(colors.accent);
  const accent = accentHex ? rgbToHex(accentHex) : FALLBACK_USER_BLOCK.accent;
  if (!background) {
    return { ...FALLBACK_USER_BLOCK, accent };
  }
  const modeRaw = (colors.mode ?? "").toLowerCase();
  const mode: "light" | "dark" = modeRaw === "light" || modeRaw === "dark" ? modeRaw : luminance(background) >= 0.5 ? "light" : "dark";
  const bgLum = luminance(background);

  let chosen: Rgb | null = null;
  if (mode === "light") {
    // One step darker than the page background.
    const candidates = [hexToRgb(colors.dark_background), hexToRgb(colors.lighter_background), hexToRgb(colors.selection)];
    chosen = candidates.find((c) => differs(c, background) && luminance(c) < bgLum) ?? null;
    if (!chosen) chosen = mix(background, [0, 0, 0], 0.06);
  } else {
    // One step lighter than the page background.
    const candidates = [hexToRgb(colors.lighter_background), hexToRgb(colors.selection)];
    chosen = candidates.find((c) => differs(c, background) && luminance(c) > bgLum) ?? null;
    if (!chosen) chosen = mix(background, [255, 255, 255], 0.08);
  }
  const userBg = chosen;
  // Very subtle prompt fill: mostly the page background, nudged toward a nearby shade.
  const promptShade =
    [hexToRgb(colors.dark_background), mode === "dark" ? hexToRgb(colors.lighter_background) : null].find(
      (c) => differs(c, background),
    ) ?? null;
  let prompt = promptShade ? mix(background, promptShade, 0.35) : mix(background, mode === "light" ? [0, 0, 0] : [255, 255, 255], 0.035);
  if (!differs(prompt, userBg)) {
    prompt = mix(background, mode === "light" ? [0, 0, 0] : [255, 255, 255], 0.035);
  }
  const muted = hexToRgb(colors.muted) ?? hexToRgb(colors.dark_foreground);
  const promptBorder = muted ? rgbToHex(muted) : "gray";
  return {
    background: rgbToHex(userBg),
    promptBackground: rgbToHex(prompt),
    promptBorder,
    accent,
    mode,
    source: "omarchy",
  };
}

export function defaultThemePaths(home = homedir()): string[] {
  return [
    join(home, ".local/state/omarchy/current/theme/colors.toml"),
    join(home, ".config/omarchy/current/theme/colors.toml"),
  ];
}

let cache: { key: string; value: UserBlockTheme } | null = null;

/** Test helper: forget the cached theme. */
export function resetThemeCache(): void {
  cache = null;
}

/**
 * Read the active Omarchy theme, cached by path + mtime + size so re-renders
 * don't hit the disk, while a theme switch is picked up on the next render.
 */
export function loadUserBlockTheme(paths: string[] = defaultThemePaths()): UserBlockTheme {
  for (const path of paths) {
    let stat;
    try {
      stat = statSync(path);
    } catch {
      continue;
    }
    const key = `${path}:${stat.mtimeMs}:${stat.size}`;
    if (cache?.key === key) return cache.value;
    try {
      const value = userBlockFromColors(parseColorsToml(readFileSync(path, "utf8")));
      cache = { key, value };
      return value;
    } catch {
      continue;
    }
  }
  return FALLBACK_USER_BLOCK;
}
