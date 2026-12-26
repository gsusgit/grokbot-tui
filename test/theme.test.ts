import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  FALLBACK_USER_BLOCK,
  loadUserBlockTheme,
  parseColorsToml,
  resetThemeCache,
  userBlockFromColors,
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

test("light theme uses dark_background for the user block", () => {
  const theme = userBlockFromColors(parseColorsToml(FLEXOKI_LIGHT));
  assert.equal(theme.background, "#f2efe4");
  assert.equal(theme.accent, "#205ea6");
  assert.equal(theme.mode, "light");
  assert.equal(theme.source, "omarchy");
});

test("dark theme uses lighter_background for the user block", () => {
  const theme = userBlockFromColors(parseColorsToml(EVERFOREST));
  assert.equal(theme.background, "#343f44");
  assert.equal(theme.accent, "#7fbbb3");
  assert.equal(theme.mode, "dark");
});

test("missing shade keys fall back to a subtle mix of the background", () => {
  const light = userBlockFromColors({ mode: "light", background: "#ffffff" });
  assert.match(light.background, /^#[0-9a-f]{6}$/);
  assert.notEqual(light.background, "#ffffff");
  assert.ok(parseInt(light.background.slice(1, 3), 16) > 0xd0, "light mix stays light");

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
    assert.equal(loadUserBlockTheme([primary, secondary]).background, "#343f44");

    writeFileSync(primary, FLEXOKI_LIGHT);
    assert.equal(loadUserBlockTheme([primary, secondary]).background, "#f2efe4");

    writeFileSync(primary, EVERFOREST);
    const later = new Date(Date.now() + 5000);
    utimesSync(primary, later, later);
    assert.equal(loadUserBlockTheme([primary, secondary]).background, "#343f44");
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
  assert.equal(dark.background, "#343f44");
  assert.equal(dark.promptBackground, "#181d20");

  const darkNoDarker = userBlockFromColors(parseColorsToml(EVERFOREST));
  assert.equal(darkNoDarker.promptBackground, "#21272c");

  const light = userBlockFromColors(parseColorsToml(FLEXOKI_LIGHT));
  assert.equal(light.background, "#f2efe4");
  assert.equal(light.promptBackground, "#e5e2d8");

  assert.notEqual(FALLBACK_USER_BLOCK.promptBackground, FALLBACK_USER_BLOCK.background);
});
