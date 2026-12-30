import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Colors used to paint the user's message block. */
export type UserBlockTheme = {
  /** Ink backgroundColor: "#rrggbb" from the Omarchy theme, or an ANSI name as fallback. */
  background: string;
  /** Prompt fill, visibly separate from both the page and the user-message background. */
  promptBackground: string;
  /** Soft border around the transparent prompt. Omarchy muted, or gray. */
  promptBorder: string;
  /** Color of the user's sender bar. */
  accent: string;
  /** Readable text, sender and Markdown colors inside user messages. Undefined without an Omarchy theme. */
  foreground?: string;
  sender?: string;
  promptForeground?: string;
  spanColors?: Record<string, string>;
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
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t].map((v) =>
    Math.round(Math.max(0, Math.min(255, v))),
  ) as Rgb;
}

function linear(color: Rgb): Rgb {
  return color.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
}

function relativeLuminance(color: Rgb): number {
  const [r, g, b] = linear(color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const x = relativeLuminance(a);
  const y = relativeLuminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function lab(color: Rgb): Rgb {
  const [r, g, b] = linear(color);
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

function distance(a: Rgb, b: Rgb): number {
  const x = lab(a);
  const y = lab(b);
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** WCAG contrast ratio between two hex colors. */
export function contrastRatio(a: string, b: string): number {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return x && y ? contrast(x, y) : 1;
}

/** Perceptual difference between two surfaces, weighted toward CIELAB lightness. */
export function colorDistance(a: string, b: string): number {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return x && y ? separation(x, y) : 0;
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
const USER_SEPARATION = 15;
const PROMPT_SEPARATION = 8;
const BLOCK_SEPARATION = 6;
const TEXT_CONTRAST = 4.5;

/** Retain the original hue as far as possible while making text readable. */
/** Surface visibility depends mainly on lightness; hue alone can leave blocks looking flat. */
function separation(a: Rgb, b: Rgb): number {
  const x = lab(a);
  const y = lab(b);
  return Math.hypot(x[0] - y[0], 0.25 * (x[1] - y[1]), 0.25 * (x[2] - y[2]));
}

function readable(color: Rgb, background: Rgb): Rgb {
  if (contrast(color, background) >= TEXT_CONTRAST) return color;
  for (let i = 1; i <= 100; i++) {
    const options = [mix(color, WHITE, i / 100), mix(color, BLACK, i / 100)].filter(
      (c) => contrast(c, background) >= TEXT_CONTRAST,
    );
    if (options.length > 0) return options.sort((a, b) => distance(a, color) - distance(b, color))[0]!;
  }
  return contrast(WHITE, background) >= contrast(BLACK, background) ? WHITE : BLACK;
}

const ANSI_COLORS: [string, string, number, string][] = [
  ["black", "dark_background", 0, "#000000"],
  ["red", "red", 1, "#cd0000"],
  ["green", "green", 2, "#00cd00"],
  ["yellow", "yellow", 3, "#cdcd00"],
  ["blue", "blue", 4, "#0000ee"],
  ["magenta", "magenta", 5, "#cd00cd"],
  ["cyan", "cyan", 6, "#00cdcd"],
  ["white", "foreground", 7, "#e5e5e5"],
  ["blackBright", "muted", 8, "#7f7f7f"],
  ["redBright", "bright_red", 9, "#ff0000"],
  ["greenBright", "bright_green", 10, "#00ff00"],
  ["yellowBright", "bright_yellow", 11, "#ffff00"],
  ["blueBright", "bright_blue", 12, "#5c5cff"],
  ["magentaBright", "bright_magenta", 13, "#ff00ff"],
  ["cyanBright", "bright_cyan", 14, "#00ffff"],
  ["whiteBright", "bright_foreground", 15, "#ffffff"],
];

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
  const endpoint = mode === "light" ? BLACK : WHITE;
  const opposite = mode === "light" ? WHITE : BLACK;
  const themeForeground = hexToRgb(colors.foreground) ?? hexToRgb(colors.color7);
  const textBase = themeForeground ?? endpoint;
  const pageText = readable(textBase, background);

  const selection = [hexToRgb(colors.selection), hexToRgb(colors.selection_background)];
  const candidates =
    mode === "light"
      ? [hexToRgb(colors.dark_background), hexToRgb(colors.lighter_background), ...selection, hexToRgb(colors.darker_background)]
      : [hexToRgb(colors.lighter_background), ...selection];

  const baseL = lab(background)[0];
  const preferredDirection = (c: Rgb): boolean => (mode === "light" ? lab(c)[0] < baseL : lab(c)[0] > baseL);
  const comfortable = (c: Rgb): boolean =>
    contrast(textBase, c) >= TEXT_CONTRAST || contrast(pageText, c) >= TEXT_CONTRAST;

  // Very strong selections are toned down while keeping their hue.
  const tones = candidates.filter((c): c is Rgb => c !== null).map((c) => {
    if (separation(c, background) <= 26) return c;
    for (let i = 99; i >= 1; i--) {
      const blended = mix(background, c, i / 100);
      if (separation(blended, background) <= 22) return blended;
    }
    return c;
  });

  const userCandidates = tones.filter(
    (c) => preferredDirection(c) && separation(c, background) >= USER_SEPARATION,
  );
  let userBg = userCandidates.find((c) => comfortable(c)) ?? null;

  // Move toward the theme's text color, with a little of its accent to preserve the palette.
  const hintBase = preferredDirection(pageText) && separation(pageText, background) >= 30 ? pageText : endpoint;
  const tinted = accentHex ? mix(hintBase, accentHex, 0.25) : hintBase;
  const hint = preferredDirection(tinted) ? tinted : hintBase;

  function generate(targets: Rgb[], valid: (c: Rgb) => boolean, wanted: number): Rgb | null {
    for (const target of targets) {
      for (let i = 1; i <= 100; i++) {
        const c = mix(background!, target, i / 100);
        if (separation(c, background!) >= wanted && valid(c)) return c;
      }
    }
    return null;
  }

  // Some themes have moderately muted foregrounds; allow a small text adjustment before reversing direction.
  const adjustable = (c: Rgb): boolean =>
    comfortable(c) || (contrast(readable(textBase, c), c) >= TEXT_CONTRAST && distance(readable(textBase, c), textBase) <= 55);

  if (!userBg) {
    userBg =
      generate([hint, pageText, endpoint], comfortable, USER_SEPARATION + 1) ??
      userCandidates.find((c) => adjustable(c)) ??
      generate([hint, endpoint], (c) => preferredDirection(c) && adjustable(c), USER_SEPARATION + 1) ??
      generate(
        [endpoint, opposite],
        (c) => separation(c, background) <= 22 && Math.max(contrast(WHITE, c), contrast(BLACK, c)) >= TEXT_CONTRAST,
        USER_SEPARATION + 1,
      ) ??
      generate([endpoint, opposite], () => true, USER_SEPARATION + 1) ??
      endpoint;
  }
  const user = userBg;

  // Prefer an intermediate shade: near-black and near-white pages have little room in the opposite direction.
  const promptValid = (c: Rgb): boolean =>
    separation(c, background) >= PROMPT_SEPARATION &&
    separation(c, user) >= BLOCK_SEPARATION &&
    separation(c, background) < separation(user, background) &&
    (comfortable(c) || adjustable(c));

  const promptCandidates =
    mode === "light"
      ? [hexToRgb(colors.dark_background), hexToRgb(colors.darker_background), hexToRgb(colors.lighter_background)]
      : [hexToRgb(colors.lighter_background), hexToRgb(colors.dark_background)];

  const prompt =
    promptCandidates.find(
      (c): c is Rgb => c !== null && promptValid(c) && separation(c, background) <= 12,
    ) ??
    generate([user, pageText, endpoint, opposite], promptValid, PROMPT_SEPARATION + 0.5) ??
    generate(
      [endpoint, opposite, textBase],
      (c) => separation(c, background) >= PROMPT_SEPARATION && separation(c, user) >= BLOCK_SEPARATION,
      PROMPT_SEPARATION + 0.5,
    ) ??
    endpoint;

  const muted = hexToRgb(colors.muted) ?? hexToRgb(colors.dark_foreground);
  const promptBorder = muted ? rgbToHex(muted) : "gray";
  const foreground =
    contrast(textBase, user) >= TEXT_CONTRAST
      ? textBase
      : contrast(pageText, user) >= TEXT_CONTRAST
        ? pageText
        : readable(textBase, user);
  const cyan = hexToRgb(colors.cyan) ?? hexToRgb(colors.color6);
  const sender = readable(accentHex ?? cyan ?? foreground, user);

  const spanColors: Record<string, string> = {};
  for (const [name, key, index, fallback] of ANSI_COLORS) {
    let value =
      (name === "white" ? themeForeground : name === "black" ? null : hexToRgb(colors[key])) ??
      hexToRgb(colors["color" + index]);
    if (!value) {
      value = name === "black" || name === "blackBright" ? foreground : mix(foreground, hexToRgb(fallback)!, 0.5);
    }
    spanColors[name] = rgbToHex(readable(value, user));
  }
  spanColors.gray = spanColors.blackBright!;
  spanColors.grey = spanColors.blackBright!;

  return {
    background: rgbToHex(user),
    promptBackground: rgbToHex(prompt),
    promptBorder,
    accent,
    foreground: rgbToHex(foreground),
    promptForeground: rgbToHex(readable(textBase, prompt)),
    sender: rgbToHex(sender),
    spanColors,
    mode,
    source: "omarchy",
  };
}

/** Color of a Markdown span inside a user message, preserving readable palette colors. */
export function userSpanColor(
  theme: Pick<UserBlockTheme, "background" | "foreground" | "spanColors">,
  color: string | undefined,
): string | undefined {
  if (!color || !theme.foreground) return color;
  const mapped = theme.spanColors?.[color];
  if (mapped) return mapped;
  const hex = hexToRgb(color);
  const bg = hexToRgb(theme.background);
  return hex && bg ? rgbToHex(readable(hex, bg)) : color;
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
