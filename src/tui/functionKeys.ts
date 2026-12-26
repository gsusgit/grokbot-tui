/**
 * Ink's useInput drops function keys (F2 arrives as input "" with no key flag),
 * so F2 is picked out of raw stdin before Ink parses it and delivered to
 * listeners registered here. The F2 bytes are removed from the chunk.
 */

type Listener = () => void;

const listeners = new Set<Listener>();

/** Legacy F2 encodings, and kitty CSI-u F2 (codepoint 57365) with optional modifiers. */
const F2_SEQUENCE = /\x1bOQ|\x1b\[Q|\x1b\[12(?:;\d+(?::\d+)?)?(?:;[\d:]+)?~|\x1b\[\[B|\x1b\[57365(?:;\d+(?::\d+)?)?(?:;[\d:]+)?u/g;

export function onF2(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Strip F2 presses from a stdin chunk and notify listeners once per press. */
export function extractF2(chunk: string): string {
  let presses = 0;
  const rest = chunk.replace(F2_SEQUENCE, () => {
    presses += 1;
    return "";
  });
  for (let i = 0; i < presses; i += 1) {
    for (const listener of listeners) listener();
  }
  return rest;
}

type ReadableStdin = {
  read: (size?: number) => unknown;
};

/**
 * Wrap stdin.read so F2 is extracted (and kitty Ctrl+C rewritten by `rewrite`)
 * before Ink sees the bytes.
 */
export function installStdinRewriter(stdin: ReadableStdin, rewrite: (chunk: string) => string = (c) => c): void {
  const orig = stdin.read.bind(stdin);
  stdin.read = ((size?: number) => {
    const chunk = orig(size);
    if (typeof chunk === "string") return extractF2(rewrite(chunk));
    if (Buffer.isBuffer(chunk)) return Buffer.from(extractF2(rewrite(chunk.toString("utf8"))), "utf8");
    return chunk;
  }) as typeof stdin.read;
}
