import { isCtrlKey } from "./keys.js";

export const MIN_COMPOSE_INNER = 1;
export const MAX_COMPOSE_INNER = 5;

export const FOOTER_HINT = "Enter send · Shift+Enter newline · F2 / Alt+S select · Alt+C copy · Esc lobby · ^C clear/quit";

export function clampCaret(caret: number, length: number): number {
  if (!Number.isFinite(caret) || caret <= 0) return 0;
  return Math.min(Math.floor(caret), Math.max(0, length));
}

export function insertAt(text: string, caret: number, chunk: string): { text: string; caret: number } {
  const c = clampCaret(caret, text.length);
  if (!chunk) return { text, caret: c };
  return { text: text.slice(0, c) + chunk + text.slice(c), caret: c + chunk.length };
}

export function deleteBackward(text: string, caret: number, count = 1): { text: string; caret: number } {
  const c = clampCaret(caret, text.length);
  const n = Math.max(0, Math.floor(count));
  if (c <= 0 || n === 0) return { text, caret: c };
  const start = Math.max(0, c - n);
  return { text: text.slice(0, start) + text.slice(c), caret: start };
}

export function deleteForward(text: string, caret: number, count = 1): { text: string; caret: number } {
  const c = clampCaret(caret, text.length);
  const n = Math.max(0, Math.floor(count));
  if (c >= text.length || n === 0) return { text, caret: c };
  const end = Math.min(text.length, c + n);
  return { text: text.slice(0, c) + text.slice(end), caret: c };
}

export function moveCaret(caret: number, length: number, delta: number): number {
  return clampCaret(caret + delta, length);
}

export type ComposeLayout = {
  lines: string[];
  /** Original-string index of the first displayed character on each visual line. */
  starts: number[];
  line: number;
  col: number;
};

type VisualLine = { text: string; start: number };

/** Word-wrap one paragraph; hard-break only a token longer than `width`. */
function wrapParagraph(para: string, paraStart: number, width: number): VisualLine[] {
  const w = Math.max(1, width);
  if (para.length === 0) return [{ text: "", start: paraStart }];
  const out: VisualLine[] = [];
  let s = 0;
  while (s < para.length) {
    const remaining = para.length - s;
    if (remaining <= w) {
      out.push({ text: para.slice(s), start: paraStart + s });
      break;
    }
    const window = para.slice(s, s + w);
    const sp = window.lastIndexOf(" ");
    if (sp > 0) {
      out.push({ text: para.slice(s, s + sp), start: paraStart + s });
      s = s + sp + 1;
    } else {
      out.push({ text: window, start: paraStart + s });
      s += w;
    }
    while (s < para.length && para[s] === " ") s += 1;
  }
  return out;
}

function visualLines(text: string, width: number): VisualLine[] {
  const w = Math.max(1, width);
  const out: VisualLine[] = [];
  let offset = 0;
  const parts = text.split("\n");
  for (let p = 0; p < parts.length; p++) {
    const para = parts[p] ?? "";
    out.push(...wrapParagraph(para, offset, w));
    offset += para.length + (p < parts.length - 1 ? 1 : 0);
  }
  if (out.length === 0) out.push({ text: "", start: 0 });
  const last = out[out.length - 1];
  if (
    last &&
    last.text.length === w &&
    text.length > 0 &&
    text[text.length - 1] !== "\n"
  ) {
    out.push({ text: "", start: text.length });
  }
  return out;
}

/**
 * Word-wrap `text` to `width` and map `caret` onto a line/column.
 * A caret sitting exactly on a wrap boundary (or a skipped wrap space / newline)
 * is shown at col 0 of the next line so the inverse cell stays inside the box.
 */
export function layoutCompose(text: string, caret: number, width: number): ComposeLayout {
  const w = Math.max(1, width);
  const c = clampCaret(caret, text.length);
  const vis = visualLines(text, w);
  const lines = vis.map((row) => row.text);
  const starts = vis.map((row) => row.start);

  let line = vis.length - 1;
  let col = vis[line]?.text.length ?? 0;
  for (let r = 0; r < vis.length; r++) {
    const row = vis[r];
    if (!row) continue;
    const lineEnd = row.start + row.text.length;
    if (c < row.start) {
      line = r;
      col = 0;
      break;
    }
    if (c <= lineEnd) {
      line = r;
      col = c - row.start;
      if (col === w && r + 1 < vis.length) {
        line = r + 1;
        col = 0;
      }
      break;
    }
  }
  return { lines, starts, line, col };
}

export function caretFromLineCol(layout: ComposeLayout, line: number, col: number, textLength: number): number {
  if (layout.lines.length === 0) return 0;
  const r = Math.min(Math.max(0, line), layout.lines.length - 1);
  const row = layout.lines[r] ?? "";
  const start = layout.starts[r] ?? 0;
  const c = start + clampCaret(col, row.length);
  return clampCaret(c, textLength);
}

export function lineStartCaret(layout: ComposeLayout): number {
  return layout.starts[layout.line] ?? 0;
}

export function lineEndCaret(layout: ComposeLayout, textLength: number): number {
  const row = layout.lines[layout.line] ?? "";
  const start = layout.starts[layout.line] ?? 0;
  return clampCaret(start + row.length, textLength);
}

/**
 * Move the caret up/down among visual/hard compose lines (never scrolls the transcript).
 * Single-line draft: up goes to the start (0), down to the end (text length).
 * Multiline draft: move one line, keeping the column (clamped to that line's length);
 * up on the first line goes to the start of that line, down on the last line goes to
 * the end of that line.
 */
export function moveCaretVertical(
  text: string,
  caret: number,
  width: number,
  dir: -1 | 1,
): number {
  const laid = layoutCompose(text, caret, width);
  if (laid.lines.length <= 1) return dir < 0 ? 0 : text.length;
  const nextLine = laid.line + dir;
  if (nextLine < 0) return lineStartCaret(laid);
  if (nextLine >= laid.lines.length) return lineEndCaret(laid, text.length);
  const nextRow = laid.lines[nextLine] ?? "";
  return caretFromLineCol(laid, nextLine, Math.min(laid.col, nextRow.length), text.length);
}

export function composeInnerHeight(lineCount: number): number {
  return Math.min(MAX_COMPOSE_INNER, Math.max(MIN_COMPOSE_INNER, lineCount));
}

export function visibleComposeWindow(
  lines: string[],
  caretLine: number,
  inner: number,
): { lines: string[]; line: number } {
  const cap = Math.max(1, inner);
  if (lines.length <= cap) return { lines, line: caretLine };
  const maxStart = Math.max(0, lines.length - cap);
  const start = Math.min(Math.max(0, caretLine - cap + 1), maxStart);
  return { lines: lines.slice(start, start + cap), line: caretLine - start };
}

/**
 * Text to paint for a compose line that does not hold the caret.
 * Ink measures an empty `<Text>` as height 0, so a blank draft line (consecutive
 * Shift+Enter) would collapse and the caret would not move down visually.
 */
export function composeDisplayLine(line: string): string {
  return line.length === 0 ? " " : line;
}

/** Split a wrapped compose line so the inverse cell sits on `col`. */
export function splitLineAtCaret(
  line: string,
  col: number,
): { before: string; cell: string; after: string } {
  const i = clampCaret(col, line.length);
  if (i >= line.length) return { before: line, cell: " ", after: "" };
  return { before: line.slice(0, i), cell: line.slice(i, i + 1), after: line.slice(i + 1) };
}

function isWordChar(ch: string | undefined): boolean {
  return ch != null && !/\s/.test(ch);
}

/** Start of the word before `caret` (skips whitespace, then the word). */
export function wordLeftCaret(text: string, caret: number): number {
  let i = clampCaret(caret, text.length);
  while (i > 0 && !isWordChar(text[i - 1])) i--;
  while (i > 0 && isWordChar(text[i - 1])) i--;
  return i;
}

/** End of the word after `caret` (skips the word, then trailing whitespace). */
export function wordRightCaret(text: string, caret: number): number {
  let i = clampCaret(caret, text.length);
  while (i < text.length && isWordChar(text[i])) i++;
  while (i < text.length && !isWordChar(text[i])) i++;
  return i;
}

export function deleteWordBackward(text: string, caret: number): { text: string; caret: number } {
  const c = clampCaret(caret, text.length);
  const start = wordLeftCaret(text, c);
  return { text: text.slice(0, start) + text.slice(c), caret: start };
}

export function deleteWordForward(text: string, caret: number): { text: string; caret: number } {
  const c = clampCaret(caret, text.length);
  let end = c;
  while (end < text.length && !isWordChar(text[end])) end++;
  while (end < text.length && isWordChar(text[end])) end++;
  return { text: text.slice(0, c) + text.slice(end), caret: c };
}

/** Shift+Enter reported as CSI-u, modifyOtherKeys, or Esc+CR (Alt/Meta+Enter). */
export function isShiftEnterSequence(input: string): boolean {
  if (!input) return false;
  if (input === "\x1b\r" || input === "\x1b\n") return true;
  if (/^(?:\x1b)?\[13;2(?::\d+)?(?:;[\d:]+)?u$/.test(input)) return true;
  if (/^(?:\x1b)?\[27;2;13~$/.test(input)) return true;
  return false;
}

/** Subset of Ink `Key` used by compose editing.
 * Kitty keyboard protocol (Ghostty on Mac): `super` is Command, `meta` is Option/Alt.
 */
export type ComposeKey = {
  return?: boolean;
  home?: boolean;
  end?: boolean;
  shift?: boolean;
  meta?: boolean;
  super?: boolean;
  ctrl?: boolean;
  leftArrow?: boolean;
  rightArrow?: boolean;
  upArrow?: boolean;
  downArrow?: boolean;
  backspace?: boolean;
  delete?: boolean;
};

export type Draft = { text: string; caret: number };

export type ComposeCommand =
  | { type: "send" }
  | { type: "set"; draft: Draft }
  | { type: "unhandled" };

function isCommand(key: ComposeKey): boolean {
  return key.super === true;
}

/**
 * Compose-box keys. Mention-menu ↑↓/Enter are handled by the caller first.
 * Home/End are not handled here (they still scroll history).
 *
 * `input` is the Ink `useInput` string: needed for Ctrl+J and for terminals
 * that report Shift+Enter as `"\n"` with `key.return` false.
 */
export function handleComposeKey(
  key: ComposeKey,
  draft: Draft,
  width: number,
  input = "",
): ComposeCommand {
  let laid: ComposeLayout | undefined;
  const getLaid = () => (laid ??= layoutCompose(draft.text, draft.caret, width));

  if (isCommand(key) && (key.backspace || key.delete)) {
    return { type: "set", draft: { text: "", caret: 0 } };
  }
  if (isCommand(key) && key.leftArrow) {
    return { type: "set", draft: { text: draft.text, caret: lineStartCaret(getLaid()) } };
  }
  if (isCommand(key) && key.rightArrow) {
    return { type: "set", draft: { text: draft.text, caret: lineEndCaret(getLaid(), draft.text.length) } };
  }
  if (key.upArrow && !key.ctrl && !isCommand(key)) {
    const caret = moveCaretVertical(draft.text, draft.caret, width, -1);
    return { type: "set", draft: { text: draft.text, caret } };
  }
  if (key.downArrow && !key.ctrl && !isCommand(key)) {
    const caret = moveCaretVertical(draft.text, draft.caret, width, 1);
    return { type: "set", draft: { text: draft.text, caret } };
  }
  const wordMod = (key.ctrl === true || key.meta === true) && !isCommand(key);
  if (key.leftArrow && wordMod) {
    return { type: "set", draft: { text: draft.text, caret: wordLeftCaret(draft.text, draft.caret) } };
  }
  if (key.rightArrow && wordMod) {
    return { type: "set", draft: { text: draft.text, caret: wordRightCaret(draft.text, draft.caret) } };
  }
  if (key.meta && !key.ctrl && (input === "b" || input === "f")) {
    const caret = input === "b" ? wordLeftCaret(draft.text, draft.caret) : wordRightCaret(draft.text, draft.caret);
    return { type: "set", draft: { text: draft.text, caret } };
  }
  if (key.home || input === "\x1b[H" || input === "\x1b[1~" || input === "\x1b[7~") {
    return { type: "set", draft: { text: draft.text, caret: lineStartCaret(getLaid()) } };
  }
  if (key.end || input === "\x1b[F" || input === "\x1b[4~" || input === "\x1b[8~") {
    return { type: "set", draft: { text: draft.text, caret: lineEndCaret(getLaid(), draft.text.length) } };
  }
  if (key.leftArrow && !key.ctrl && !isCommand(key)) {
    return { type: "set", draft: { text: draft.text, caret: moveCaret(draft.caret, draft.text.length, -1) } };
  }
  if (key.rightArrow && !key.ctrl && !isCommand(key)) {
    return { type: "set", draft: { text: draft.text, caret: moveCaret(draft.caret, draft.text.length, 1) } };
  }
  const ctrlJ = isCtrlKey(input, key, "j") || (Boolean(key.ctrl) && input === "\n");
  const lineFeedWithoutReturn = input === "\n" && !key.return;
  if ((key.return && (key.shift || key.meta)) || lineFeedWithoutReturn || ctrlJ || isShiftEnterSequence(input)) {
    return { type: "set", draft: insertAt(draft.text, draft.caret, "\n") };
  }
  if (key.backspace && (key.ctrl || key.meta || input === "\x08" || input === "\x1b\x7f")) {
    return { type: "set", draft: deleteWordBackward(draft.text, draft.caret) };
  }
  if (key.delete && key.ctrl && !isCommand(key)) {
    return { type: "set", draft: deleteWordForward(draft.text, draft.caret) };
  }
  if (isCtrlKey(input, key, "w") || input === "\x17") {
    return { type: "set", draft: deleteWordBackward(draft.text, draft.caret) };
  }
  if (key.ctrl && !key.shift && !key.leftArrow && !key.rightArrow && !key.upArrow && !key.downArrow) {
    return { type: "unhandled" };
  }
  if (key.return || input === "\r") {
    return { type: "send" };
  }
  // Repeated backspace/delete bytes arriving in one chunk delete N characters.
  if (key.backspace || /^\x7f+$/.test(input) || /^\x08{2,}$/.test(input)) {
    const count = /^\x7f+$/.test(input) || /^\x08+$/.test(input) ? input.length : 1;
    return { type: "set", draft: deleteBackward(draft.text, draft.caret, count) };
  }
  if (key.delete || /^(?:\x1b\[3~)+$/.test(input)) {
    const matches = input.match(/\x1b\[3~/g);
    const count = matches && matches.length > 0 ? matches.length : 1;
    return { type: "set", draft: deleteForward(draft.text, draft.caret, count) };
  }
  return { type: "unhandled" };
}
