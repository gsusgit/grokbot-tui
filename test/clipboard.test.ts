import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  insertPastedImagePath,
  pastedImagesDir,
  readClipboardPaste,
  type ExecFileFn,
} from "../src/tui/clipboard.ts";

function mockExec(handlers: Record<string, Buffer | Error>): { execFile: ExecFileFn; calls: string[] } {
  const calls: string[] = [];
  const execFile: ExecFileFn = async (_file, args) => {
    const key = args.join(" ");
    calls.push(key);
    const hit = handlers[key];
    if (hit instanceof Error) throw hit;
    if (!hit) throw new Error("unexpected " + key);
    return { stdout: hit };
  };
  return { execFile, calls };
}

const fixed = {
  now: () => new Date(2026, 11, 26, 10, 41, 5),
  randomHex: () => "ab12",
};

test("image/png is saved under ~/.cache/groki/tui-images and returned as a path", async () => {
  const home = mkdtempSync(join(tmpdir(), "groki-clip-"));
  try {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    const { execFile, calls } = mockExec({
      "--list-types": Buffer.from("text/plain\nimage/png\n"),
      "--type image/png": png,
    });
    const result = await readClipboardPaste({ execFile, home, ...fixed });
    assert.equal(result.kind, "image");
    if (result.kind !== "image") return;
    assert.equal(result.path, join(pastedImagesDir(home), "img-20261226-104105-ab12.png"));
    assert.deepEqual(readFileSync(result.path), png);
    assert.ok(result.path.includes(join(".cache", "groki", "tui-images")));
    assert.deepEqual(calls, ["--list-types", "--type image/png"]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("image/png is preferred over jpeg, and jpeg is used when png is absent", async () => {
  const home = mkdtempSync(join(tmpdir(), "groki-clip-"));
  try {
    const both = mockExec({
      "--list-types": Buffer.from("image/jpeg\nimage/png\n"),
      "--type image/png": Buffer.from("png"),
    });
    const png = await readClipboardPaste({ execFile: both.execFile, home, ...fixed });
    assert.equal(png.kind, "image");
    if (png.kind === "image") assert.match(png.path, /\.png$/);

    const jpeg = mockExec({
      "--list-types": Buffer.from("image/jpeg\n"),
      "--type image/jpeg": Buffer.from("jpg"),
    });
    const jpg = await readClipboardPaste({ execFile: jpeg.execFile, home, ...fixed, randomHex: () => "cd34" });
    assert.equal(jpg.kind, "image");
    if (jpg.kind === "image") {
      assert.match(jpg.path, /\.jpg$/);
      assert.equal(readFileSync(jpg.path, "utf8"), "jpg");
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("clipboard without an image falls back to text", async () => {
  const { execFile } = mockExec({
    "--list-types": Buffer.from("text/plain;charset=utf-8\ntext/plain\n"),
    "--no-newline": Buffer.from("hola pegado"),
  });
  const result = await readClipboardPaste({ execFile });
  assert.deepEqual(result, { kind: "text", text: "hola pegado" });
});

test("empty clipboard, missing wl-paste, and command failure return empty", async () => {
  const empty = mockExec({
    "--list-types": Buffer.from(""),
    "--no-newline": Buffer.from(""),
  });
  assert.deepEqual(await readClipboardPaste({ execFile: empty.execFile }), { kind: "empty" });

  const missing: ExecFileFn = async () => {
    throw new Error("spawn wl-paste ENOENT");
  };
  assert.deepEqual(await readClipboardPaste({ execFile: missing }), { kind: "empty" });
});

test("pasted image path is inserted at the caret with surrounding spaces", () => {
  const path = "/home/gsus/.cache/groki/tui-images/img-20261226-104105-ab12.png";
  assert.deepEqual(insertPastedImagePath("", 0, path), { text: path + " ", caret: path.length + 1 });
  assert.deepEqual(insertPastedImagePath("mira", 4, path), {
    text: "mira " + path + " ",
    caret: ("mira " + path + " ").length,
  });
  assert.deepEqual(insertPastedImagePath("mira ", 5, path), {
    text: "mira " + path + " ",
    caret: ("mira " + path + " ").length,
  });
  assert.deepEqual(insertPastedImagePath("ab", 1, path), {
    text: "a " + path + " b",
    caret: ("a " + path + " ").length,
  });
});
