import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  colorDistance,
  contrastRatio,
  FALLBACK_USER_BLOCK,
  loadUserBlockTheme,
  parseColorsToml,
  resetThemeCache,
  userBlockFromColors,
  userSpanColor,
  type UserBlockTheme,
} from "../src/tui/theme.ts";
import { turnsToRows } from "../src/tui/layout.ts";

const FLEXOKI_LIGHT = `mode = "light"
accent = "#205EA6"
selection = "#CECDC3"
background = "#FFFCF0"
dark_background = "#f2efe4"
darker_background = "#e5e2d8"
lighter_background = "#E6E4D9"
foreground = "#100F0F"
`;

const EVERFOREST = `mode = "dark"
accent = "#7fbbb3"
selection = "#3d484d"
background = "#2d353b"
dark_background = "#21272c"
lighter_background = "#343f44"
foreground = "#d3c6aa"
`;

test("parseColorsToml reads quoted and bare values and skips comments", () => {
  const parsed = parseColorsToml('# comment\nmode = "light"\nbackground = "#FFFCF0" # trailing\n\n[section]\naccent = "#205EA6"\n');
  assert.deepEqual(parsed, { mode: "light", background: "#FFFCF0", accent: "#205EA6" });
});

test("light theme skips a too-close dark_background and uses a distinct palette shade", () => {
  const theme = userBlockFromColors(parseColorsToml(FLEXOKI_LIGHT));
  assert.equal(theme.background, "#cecdc3");
  assert.equal(theme.accent, "#205ea6");
  assert.equal(theme.mode, "light");
  assert.equal(theme.source, "omarchy");
});

test("dark theme strengthens a too-close lighter_background", () => {
  const theme = userBlockFromColors(parseColorsToml(EVERFOREST));
  assert.equal(theme.background, "#545b5a");
  assert.equal(theme.accent, "#7fbbb3");
  assert.equal(theme.mode, "dark");
});

test("missing shade keys fall back to a visible mix of the background", () => {
  const light = userBlockFromColors({ mode: "light", background: "#ffffff" });
  assert.match(light.background, /^#[0-9a-f]{6}$/);
  assert.notEqual(light.background, "#ffffff");
  assert.ok(parseInt(light.background.slice(1, 3), 16) > 0xc0, "light mix stays light");

  const dark = userBlockFromColors({ mode: "dark", background: "#000000", selection: "#000000" });
  assert.notEqual(dark.background, "#000000");
  assert.ok(parseInt(dark.background.slice(1, 3), 16) < 0x40, "dark mix stays dark");
});

test("mode is inferred from background luminance when absent", () => {
  assert.equal(userBlockFromColors({ background: "#fafafa", dark_background: "#eeeeee" }).mode, "light");
  assert.equal(userBlockFromColors({ background: "#101010", lighter_background: "#202020" }).mode, "dark");
});

test("theme without a background color falls back to ANSI", () => {
  const theme = userBlockFromColors({ accent: "#123456" });
  assert.equal(theme.background, FALLBACK_USER_BLOCK.background);
  assert.equal(theme.accent, "#123456");
});

test("loadUserBlockTheme falls back when no colors.toml exists", () => {
  resetThemeCache();
  const dir = mkdtempSync(join(tmpdir(), "grokbot-theme-"));
  try {
    assert.deepEqual(loadUserBlockTheme([join(dir, "missing.toml")]), FALLBACK_USER_BLOCK);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadUserBlockTheme reads the file, uses the second path, and follows mtime changes", () => {
  resetThemeCache();
  const dir = mkdtempSync(join(tmpdir(), "grokbot-theme-"));
  try {
    const primary = join(dir, "primary.toml");
    const secondary = join(dir, "secondary.toml");
    writeFileSync(secondary, EVERFOREST);
    assert.equal(loadUserBlockTheme([primary, secondary]).background, "#545b5a");

    writeFileSync(primary, FLEXOKI_LIGHT);
    assert.equal(loadUserBlockTheme([primary, secondary]).background, "#cecdc3");

    writeFileSync(primary, EVERFOREST);
    const later = new Date(Date.now() + 5000);
    utimesSync(primary, later, later);
    assert.equal(loadUserBlockTheme([primary, secondary]).background, "#545b5a");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    resetThemeCache();
  }
});

test("user rows are left-aligned and identifiable by role for the background block", () => {
  const rows = turnsToRows(
    [
      { id: "1", role: "user", speaker: "you", text: "hola **equipo**" },
      { id: "2", role: "assistant", speaker: "Ada", text: "buenas" },
    ],
    40,
    "Ada",
  );
  const user = rows.filter((r) => r.role === "user" && r.kind === "body");
  const bot = rows.filter((r) => r.role === "assistant" && r.kind === "body");
  assert.equal(user.length, 1);
  assert.equal(user[0]?.text, "hola equipo");
  assert.equal(user[0]?.align, "start");
  assert.ok(user[0]?.spans?.some((s) => s.text === "equipo" && s.bold));
  assert.equal(bot[0]?.text, "buenas");
  assert.equal(bot[0]?.align, "start");
});

test("prompt background differs from the user block and the page background", () => {
  const dark = userBlockFromColors(parseColorsToml(EVERFOREST + 'darker_background = "#181d20"\n'));
  assert.equal(dark.background, "#545b5a");
  assert.equal(dark.promptBackground, "#41494b");

  const darkNoDarker = userBlockFromColors(parseColorsToml(EVERFOREST));
  assert.equal(darkNoDarker.promptBackground, "#41494b");

  const light = userBlockFromColors(parseColorsToml(FLEXOKI_LIGHT));
  assert.equal(light.background, "#cecdc3");
  assert.equal(light.promptBackground, "#e5e2d8");

  assert.notEqual(FALLBACK_USER_BLOCK.promptBackground, FALLBACK_USER_BLOCK.background);
});

const SOLITUDE = `mode = "dark"

accent = "#798186"
selection = "#343d41"
muted = "#4b4e55"

background = "#101315"
dark_background = "#0c0e10"
darker_background = "#080a0b"
lighter_background = "#101315"

foreground = "#cacccc"
dark_foreground = "#4b4e55"
light_foreground = "#cbc2be"
bright_foreground = "#a5aeb4"

hyprland_active_border = "rgba(798186ee) rgba(caccccee)"
hyprland_inactive_border = "rgb(1e1e1e)"
active_border_color = "#a8adb0"
active_tab_background = "#798186"

red = "#565d60"
yellow = "#d9dbdc"
green = "#9fa5a9"
cyan = "#707070"
blue = "#798186"
magenta = "#aeaeae"

bright_red = "#de6145"
bright_yellow = "#c9c2b4"
bright_green = "#343d41"
bright_cyan = "#707070"
bright_blue = "#5d6367"
bright_magenta = "#9a9a9a"`;

function assertVisible(name: string, colors: Record<string, string>, theme: UserBlockTheme = userBlockFromColors(colors)): void {
  const page = colors.background!;
  assert.ok(colorDistance(theme.background, page) >= 15, name + ": user block must stand out from the page");
  assert.ok(colorDistance(theme.promptBackground, page) >= 8, name + ": prompt must stand out from the page");
  assert.ok(colorDistance(theme.background, theme.promptBackground) >= 6, name + ": prompt and user block must be distinct");
  for (const [label, color] of Object.entries({
    foreground: theme.foreground,
    sender: theme.sender,
    ...theme.spanColors,
  })) {
    assert.ok(color, name + ": missing " + label);
    const ratio = contrastRatio(color, theme.background);
    assert.ok(ratio >= 4.5, name + ": " + label + " contrast is " + ratio.toFixed(2));
  }
  assert.ok(theme.promptForeground);
  assert.ok(contrastRatio(theme.promptForeground, theme.promptBackground) >= 4.5, name + ": prompt text is not readable");
}

test("Solitude makes both user messages and the prompt visible and keeps text readable", () => {
  const colors = parseColorsToml(SOLITUDE);
  const theme = userBlockFromColors(colors);
  assert.equal(theme.mode, "dark");
  assert.equal(theme.background, "#343d41");
  assert.equal(theme.foreground, "#cacccc");
  assert.ok(contrastRatio(colors.cyan!, theme.background) < 3, "the former cyan text was hard to read");
  assertVisible("Solitude", colors, theme);
});

test("dark and light themes skip shades that are too close to the page", () => {
  const cases: Record<string, string>[] = [
    { mode: "dark", background: "#101010", foreground: "#dddddd", lighter_background: "#131313", dark_background: "#0e0e0e", selection: "#151515", accent: "#333333" },
    { mode: "light", background: "#ffffff", foreground: "#222222", dark_background: "#fdfdfd", lighter_background: "#fafafa", selection: "#f8f8f8", accent: "#eeeeee" },
    { mode: "dark", background: "#000000" },
    { mode: "light", background: "#ffffff" },
    { mode: "dark", background: "#2d353b", foreground: "#d3c6aa" },
    { mode: "light", background: "#faf4ed", foreground: "#575279", accent: "#56949f", cyan: "#d7827e" },
    { mode: "dark", background: "#777777", foreground: "#888888" },
    { mode: "dark", background: "#101010", foreground: "#eeeeee", selection: "#f0f0f0" },
    { mode: "light", background: "#fafafa", foreground: "#111111", selection: "#101010" },
    { mode: "dark", background: "#101010", foreground: "#eeeeee", lighter_background: "invalid" },
  ];
  for (const mode of ["dark", "light"]) {
    for (const background of ["#000000", "#080808", "#333333", "#555555", "#808080", "#aaaaaa", "#dddddd", "#ffffff"]) {
      cases.push({ mode, background });
    }
  }
  for (const colors of cases) assertVisible(JSON.stringify(colors), colors);
  for (const source of [FLEXOKI_LIGHT, EVERFOREST]) {
    const colors = parseColorsToml(source);
    assertVisible(colors.background!, colors);
  }
});

test("dark and light themes read selection_background, including legacy palettes", () => {
  const dark = userBlockFromColors({
    mode: "dark",
    background: "#141414",
    foreground: "#e4e4e4",
    selection_background: "#404040",
    color6: "#888888",
  });
  assert.equal(dark.background, "#404040");
  assert.ok(contrastRatio(dark.sender!, dark.background) >= 4.5);

  const light = userBlockFromColors({
    mode: "light",
    background: "#ffffff",
    foreground: "#222222",
    selection_background: "#cccccc",
  });
  assert.equal(light.background, "#cccccc");
  assertVisible("dark legacy", { background: "#141414" }, dark);
  assertVisible("light legacy", { background: "#ffffff" }, light);
});

test("palette shades with enough contrast are preserved and Markdown colors follow the same readability rule", () => {
  const dark = userBlockFromColors({
    mode: "dark",
    background: "#1e1e2e",
    foreground: "#cdd6f4",
    lighter_background: "#45475a",
    cyan: "#94e2d5",
  });
  assert.equal(dark.background, "#45475a");
  assert.equal(userSpanColor(dark, "cyan"), "#94e2d5");
  assert.equal(userSpanColor(dark, undefined), undefined);

  const light = userBlockFromColors({ mode: "light", background: "#ffffff", foreground: "#222222" });
  assert.ok(contrastRatio(userSpanColor(light, "#ffffee")!, light.background) >= 4.5);
  assert.equal(userSpanColor(FALLBACK_USER_BLOCK, "cyan"), "cyan");
});
