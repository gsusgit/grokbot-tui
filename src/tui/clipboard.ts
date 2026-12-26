import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

export type ClipboardPaste =
  | { kind: "image"; path: string }
  | { kind: "text"; text: string }
  | { kind: "empty" };

export type ExecFileFn = (
  file: string,
  args: string[],
  options: { timeout: number; encoding: "buffer"; maxBuffer: number },
) => Promise<{ stdout: Buffer }>;

export type ClipboardIo = {
  execFile?: ExecFileFn;
  home?: string;
  now?: () => Date;
  randomHex?: () => string;
  timeoutMs?: number;
};

const IMAGE_TYPES: { mime: string; ext: string }[] = [
  { mime: "image/png", ext: "png" },
  { mime: "image/jpeg", ext: "jpg" },
  { mime: "image/webp", ext: "webp" },
  { mime: "image/gif", ext: "gif" },
];

const defaultExecFile: ExecFileFn = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { ...options, encoding: "buffer" }, (error, stdout) => {
      if (error) reject(error);
      else resolve({ stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout) });
    });
  });

function stamp(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    String(date.getFullYear()) +
    p(date.getMonth() + 1) +
    p(date.getDate()) +
    "-" +
    p(date.getHours()) +
    p(date.getMinutes()) +
    p(date.getSeconds())
  );
}

/** Directory for pasted clipboard images. Under ~/.cache/groki, never directly in ~. */
export function pastedImagesDir(home = homedir()): string {
  return join(home, ".cache", "groki", "tui-images");
}

/**
 * Read the Wayland clipboard with wl-paste.
 * Prefers an image (saved under ~/.cache/groki/tui-images), then text.
 * Never throws: failures and an empty clipboard return { kind: "empty" }.
 */
export async function readClipboardPaste(io: ClipboardIo = {}): Promise<ClipboardPaste> {
  const run = io.execFile ?? defaultExecFile;
  const timeout = io.timeoutMs ?? 1500;
  const opts = { timeout, encoding: "buffer" as const, maxBuffer: 32 * 1024 * 1024 };

  let types: string[] = [];
  try {
    const listed = await run("wl-paste", ["--list-types"], opts);
    types = listed.stdout
      .toString("utf8")
      .split(/\r?\n/)
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean);
  } catch {
    return { kind: "empty" };
  }

  const image = IMAGE_TYPES.find((item) => types.includes(item.mime));
  if (image) {
    try {
      const data = await run("wl-paste", ["--type", image.mime], opts);
      if (data.stdout.length > 0) {
        const dir = pastedImagesDir(io.home ?? homedir());
        mkdirSync(dir, { recursive: true });
        const now = io.now ?? (() => new Date());
        const hex = (io.randomHex ?? (() => randomBytes(2).toString("hex")))();
        const path = join(dir, `img-${stamp(now())}-${hex}.${image.ext}`);
        writeFileSync(path, data.stdout);
        return { kind: "image", path };
      }
    } catch {
      // Fall through to text.
    }
  }

  try {
    const text = await run("wl-paste", ["--no-newline"], opts);
    const value = text.stdout.toString("utf8");
    if (value.length > 0) return { kind: "text", text: value };
  } catch {
    return { kind: "empty" };
  }
  return { kind: "empty" };
}

/** Insert a pasted image path at the caret, spaced so a comment can follow. */
export function insertPastedImagePath(
  text: string,
  caret: number,
  path: string,
): { text: string; caret: number } {
  const c = Math.max(0, Math.min(caret, text.length));
  const prev = c > 0 ? text[c - 1] : "";
  const lead = prev && prev !== " " && prev !== "\n" && prev !== "\t" ? " " : "";
  const chunk = `${lead}${path} `;
  return { text: text.slice(0, c) + chunk + text.slice(c), caret: c + chunk.length };
}
