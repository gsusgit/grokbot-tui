import { spawn } from "node:child_process";

export type ClipboardWriter = "wl-copy" | "xclip" | "xsel" | "osc52";

export type CopyIo = {
  /** Run a clipboard tool, feeding `text` on stdin. Resolves false when it fails. */
  run?: (file: string, args: string[], text: string) => Promise<boolean>;
  /** Emit an OSC 52 clipboard sequence to the terminal. */
  writeOsc52?: (sequence: string) => void;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
};

function defaultRun(timeoutMs: number) {
  return (file: string, args: string[], text: string) =>
    new Promise<boolean>((resolve) => {
      let child;
      try {
        child = spawn(file, args, { stdio: ["pipe", "ignore", "ignore"] });
      } catch {
        resolve(false);
        return;
      }
      const timer = setTimeout(() => {
        child.kill();
        resolve(false);
      }, timeoutMs);
      child.on("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(text);
    });
}

/** OSC 52: ask the terminal to put `text` on the clipboard. */
export function osc52Sequence(text: string): string {
  return `\x1b]52;c;${Buffer.from(text, "utf8").toString("base64")}\x07`;
}

/**
 * Copy text to the system clipboard: wl-copy (Wayland), then xclip / xsel (X11),
 * then OSC 52 through the terminal. Returns the writer that worked, or null.
 */
export async function writeClipboardText(text: string, io: CopyIo = {}): Promise<ClipboardWriter | null> {
  if (!text) return null;
  const run = io.run ?? defaultRun(io.timeoutMs ?? 1500);
  const env = io.env ?? process.env;
  const candidates: Array<[ClipboardWriter, string, string[]]> = [];
  if (env.WAYLAND_DISPLAY) candidates.push(["wl-copy", "wl-copy", []]);
  if (env.DISPLAY) {
    candidates.push(["xclip", "xclip", ["-selection", "clipboard"]]);
    candidates.push(["xsel", "xsel", ["--clipboard", "--input"]]);
  }
  if (!env.WAYLAND_DISPLAY) candidates.push(["wl-copy", "wl-copy", []]);
  for (const [name, file, args] of candidates) {
    try {
      if (await run(file, args, text)) return name;
    } catch {
      // Try the next writer.
    }
  }
  if (io.writeOsc52) {
    try {
      io.writeOsc52(osc52Sequence(text));
      return "osc52";
    } catch {
      return null;
    }
  }
  return null;
}

/** Latest message text from `role`. Assistant cards (questions, approvals) are skipped. */
export function latestMessageText(
  turns: Array<{ role: string; text: string; card?: unknown }>,
  role: "assistant" | "user",
): string | undefined {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (!turn || turn.role !== role) continue;
    if (role === "assistant" && turn.card) continue;
    if (turn.text.trim()) return turn.text;
  }
  return undefined;
}
