/**
 * Terminal Markdown renderer for transcript rows.
 *
 * Produces one styled line per terminal row. Plain text (no Markdown) renders
 * exactly like `wrapText`, so row counts and scroll behaviour stay the same
 * for messages without markup. No escape sequences are emitted: styles are
 * returned as spans and painted by Ink, so width math stays exact.
 */

export type MdSpan = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  underline?: boolean;
  dim?: boolean;
  /** Named Ink/ANSI color. */
  color?: string;
};

export type MdLine = {
  /** Visible text of the row (concatenation of span texts). */
  text: string;
  spans: MdSpan[];
};

type Style = Omit<MdSpan, "text">;

export const MD_COLORS = {
  code: "yellow",
  link: "blue",
  heading: "magenta",
  rule: "gray",
  frame: "gray",
  bullet: "cyan",
  quote: "gray",
} as const;

/* ------------------------------------------------------------------ */
/* Inline                                                              */
/* ------------------------------------------------------------------ */

const PUNCT_ESCAPE_RE = /\\([\\`*_{}\[\]()#+\-.!~>|])/; // eslint-disable-line no-useless-escape

function isWordChar(ch: string | undefined): boolean {
  return ch != null && /[\p{L}\p{N}]/u.test(ch);
}

function isSpace(ch: string | undefined): boolean {
  return ch == null || /\s/.test(ch);
}

function mergeStyle(base: Style, extra: Style): Style {
  return { ...base, ...extra };
}

function pushSpan(out: MdSpan[], text: string, style: Style): void {
  if (text.length === 0) return;
  const last = out[out.length - 1];
  if (last && sameStyle(last, style)) {
    last.text += text;
    return;
  }
  out.push({ text, ...style });
}

function sameStyle(span: MdSpan, style: Style): boolean {
  return (
    !!span.bold === !!style.bold &&
    !!span.italic === !!style.italic &&
    !!span.strike === !!style.strike &&
    !!span.underline === !!style.underline &&
    !!span.dim === !!style.dim &&
    span.color === style.color
  );
}

/** Find closing delimiter run for emphasis starting after `from`. */
function findCloser(src: string, from: number, delim: string): number {
  let i = from;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") {
      // skip code spans so delimiters inside code do not close emphasis
      const run = runLength(src, i, "`");
      const close = findBacktickClose(src, i + run, run);
      if (close >= 0) {
        i = close + run;
        continue;
      }
    }
    if (src.startsWith(delim, i)) {
      const run = runLength(src, i, delim[0]!);
      const prev = src[i - 1];
      const next = src[i + delim.length];
      const canClose =
        !isSpace(prev) &&
        (delim[0] !== "_" || !isWordChar(next)) &&
        (delim.length > 1 || run === 1 || run >= 3 || true);
      if (canClose) {
        if (delim.length === 1 && run >= 2) {
          // `**` closes bold; a single `*` closer is the last star of the run.
          return i + run - 1;
        }
        if (delim.length === 2 && run === 3) return i + 1;
        return i;
      }
      i += run;
      continue;
    }
    i++;
  }
  return -1;
}

function runLength(src: string, at: number, ch: string): number {
  let n = 0;
  while (src[at + n] === ch) n++;
  return n;
}

function findBacktickClose(src: string, from: number, run: number): number {
  let i = from;
  while (i < src.length) {
    if (src[i] === "`") {
      const n = runLength(src, i, "`");
      if (n === run) return i;
      i += n;
      continue;
    }
    i++;
  }
  return -1;
}

/** Parse inline Markdown into styled spans. */
export function parseInline(src: string, base: Style = {}): MdSpan[] {
  const out: MdSpan[] = [];
  let literal = "";
  let i = 0;
  const flush = () => {
    pushSpan(out, literal, base);
    literal = "";
  };

  while (i < src.length) {
    const ch = src[i]!;

    if (ch === "\\") {
      const m = PUNCT_ESCAPE_RE.exec(src.slice(i, i + 2));
      if (m) {
        literal += m[1];
        i += 2;
        continue;
      }
    }

    // inline code
    if (ch === "`") {
      const run = runLength(src, i, "`");
      const close = findBacktickClose(src, i + run, run);
      if (close > i + run - 1 && close >= i + run) {
        let code = src.slice(i + run, close);
        if (code.startsWith(" ") && code.endsWith(" ") && code.trim().length > 0) code = code.slice(1, -1);
        flush();
        pushSpan(out, code.replace(/\n/g, " "), mergeStyle(base, { color: MD_COLORS.code }));
        i = close + run;
        continue;
      }
      literal += "`".repeat(run);
      i += run;
      continue;
    }

    // image ![alt](url) -> alt (or url)
    // link  [text](url)
    if (ch === "[" || (ch === "!" && src[i + 1] === "[")) {
      const isImage = ch === "!";
      const open = isImage ? i + 1 : i;
      const link = parseLink(src, open);
      if (link) {
        flush();
        const label = link.label.length > 0 ? link.label : link.url;
        const style = mergeStyle(base, { color: MD_COLORS.link, underline: true });
        if (isImage) {
          pushSpan(out, "🖼 ", mergeStyle(base, { dim: true }));
        }
        for (const span of parseInline(label, style)) out.push(span);
        i = link.end;
        continue;
      }
    }

    // autolink <https://...>
    if (ch === "<") {
      const m = /^<(https?:\/\/[^\s>]+)>/.exec(src.slice(i));
      if (m) {
        flush();
        pushSpan(out, m[1]!, mergeStyle(base, { color: MD_COLORS.link, underline: true }));
        i += m[0].length;
        continue;
      }
    }

    // strikethrough
    if (src.startsWith("~~", i) && !isSpace(src[i + 2])) {
      const close = findCloser(src, i + 2, "~~");
      if (close > i + 2) {
        flush();
        for (const span of parseInline(src.slice(i + 2, close), mergeStyle(base, { strike: true }))) out.push(span);
        i = close + 2;
        continue;
      }
    }

    // bold / italic
    if (ch === "*" || ch === "_") {
      const run = runLength(src, i, ch);
      const prev = src[i - 1];
      const next = src[i + run];
      const underscoreOk = ch !== "_" || !isWordChar(prev);
      if (underscoreOk && !isSpace(next) && run <= 3) {
        if (run >= 2) {
          const close = findCloser(src, i + 2, ch + ch);
          if (close > i + 2) {
            flush();
            const style = mergeStyle(base, run === 3 ? { bold: true, italic: true } : { bold: true });
            for (const span of parseInline(src.slice(i + 2, close), style)) out.push(span);
            i = close + (run === 3 ? 3 : 2);
            continue;
          }
        }
        if (run === 1 || run === 3) {
          const close = findCloser(src, i + 1, ch);
          if (close > i + 1) {
            flush();
            for (const span of parseInline(src.slice(i + 1, close), mergeStyle(base, { italic: true }))) out.push(span);
            i = close + 1;
            continue;
          }
        }
      }
      literal += ch.repeat(run);
      i += run;
      continue;
    }

    literal += ch;
    i++;
  }
  flush();
  return out;
}

function parseLink(src: string, open: number): { label: string; url: string; end: number } | null {
  let depth = 0;
  let i = open;
  let close = -1;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "[") depth++;
    if (ch === "]") {
      depth--;
      if (depth === 0) {
        close = i;
        break;
      }
    }
    if (ch === "\n") return null;
    i++;
  }
  if (close < 0 || src[close + 1] !== "(") return null;
  let j = close + 2;
  let parens = 1;
  while (j < src.length) {
    const ch = src[j]!;
    if (ch === "\\") {
      j += 2;
      continue;
    }
    if (ch === "(") parens++;
    if (ch === ")") {
      parens--;
      if (parens === 0) break;
    }
    if (ch === "\n") return null;
    j++;
  }
  if (j >= src.length || parens !== 0) return null;
  const label = src.slice(open + 1, close);
  let url = src.slice(close + 2, j).trim();
  // drop optional title
  url = url.replace(/\s+("[^"]*"|'[^']*')$/, "");
  if (/\s/.test(url) && !url.startsWith("<")) return null;
  return { label, url: url.replace(/^<|>$/g, ""), end: j + 1 };
}

/* ------------------------------------------------------------------ */
/* Wrapping                                                            */
/* ------------------------------------------------------------------ */

type Cell = { ch: string; style: Style };

function toCells(spans: MdSpan[]): Cell[] {
  const cells: Cell[] = [];
  for (const span of spans) {
    const { text, ...style } = span;
    // index by UTF-16 units so widths match String.length used by wrapLine
    for (let k = 0; k < text.length; k++) cells.push({ ch: text[k]!, style });
  }
  return cells;
}

function cellsToLine(cells: Cell[], prefix: MdSpan[] = []): MdLine {
  const spans: MdSpan[] = [];
  for (const p of prefix) pushSpan(spans, p.text, stripText(p));
  for (const c of cells) pushSpan(spans, c.ch, c.style);
  return { text: spans.map((s) => s.text).join(""), spans };
}

function stripText(span: MdSpan): Style {
  const { text: _t, ...style } = span;
  return style;
}

/**
 * Same break rules as `wrapLine` in layout.ts, but keeps a style per char.
 */
function wrapCells(cells: Cell[], width: number): Cell[][] {
  if (width < 1) return [cells];
  if (cells.length === 0) return [[]];
  const out: Cell[][] = [];
  let rest = cells;
  while (rest.length > width) {
    const slice = rest.slice(0, width);
    let breakAt = -1;
    for (let k = slice.length - 1; k >= 0; k--) {
      if (slice[k]!.ch === " ") {
        breakAt = k;
        break;
      }
    }
    if (breakAt >= Math.max(1, Math.floor(width / 4))) {
      out.push(rest.slice(0, breakAt));
      rest = rest.slice(breakAt + 1);
    } else {
      out.push(slice);
      rest = rest.slice(width);
    }
    while (rest.length > 0 && /^\s$/.test(rest[0]!.ch)) rest = rest.slice(1);
  }
  if (rest.length > 0 || out.length === 0) out.push(rest);
  return out;
}

function plain(text: string, style: Style = {}): MdSpan {
  return { text, ...style };
}

function wrapWithPrefixes(
  spans: MdSpan[],
  width: number,
  firstPrefix: MdSpan[],
  contPrefix: MdSpan[],
): MdLine[] {
  const firstLen = firstPrefix.reduce((n, s) => n + s.text.length, 0);
  const contLen = contPrefix.reduce((n, s) => n + s.text.length, 0);
  const cells = toCells(spans);
  // If prefixes eat the whole width, degrade to no prefix.
  if (width - Math.max(firstLen, contLen) < 1) {
    return wrapCells(cells, width).map((c) => cellsToLine(c));
  }
  const lines: MdLine[] = [];
  let rest = cells;
  let first = true;
  do {
    const avail = width - (first ? firstLen : contLen);
    const parts = wrapCells(rest, avail);
    const head = parts[0] ?? [];
    lines.push(cellsToLine(head, first ? firstPrefix : contPrefix));
    // consume what wrapCells consumed for the first produced line
    rest = consumeFirst(rest, avail);
    first = false;
  } while (rest.length > 0);
  return lines;
}

/** Remaining cells after the first line produced by wrapCells(rest, width). */
function consumeFirst(rest: Cell[], width: number): Cell[] {
  if (width < 1 || rest.length <= width) return [];
  const slice = rest.slice(0, width);
  let breakAt = -1;
  for (let k = slice.length - 1; k >= 0; k--) {
    if (slice[k]!.ch === " ") {
      breakAt = k;
      break;
    }
  }
  let next = breakAt >= Math.max(1, Math.floor(width / 4)) ? rest.slice(breakAt + 1) : rest.slice(width);
  while (next.length > 0 && /^\s$/.test(next[0]!.ch)) next = next.slice(1);
  return next;
}

/* ------------------------------------------------------------------ */
/* Blocks                                                              */
/* ------------------------------------------------------------------ */

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/;
const HEADING_RE = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
const HR_RE = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const QUOTE_RE = /^ {0,3}>\s?(.*)$/;
const UL_RE = /^(\s*)([-*+])\s+(.*)$/;
const OL_RE = /^(\s*)(\d{1,9})([.)])\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?\s*$/;

function isTableRow(line: string): boolean {
  return line.includes("|") && line.trim().length > 0;
}

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
      continue;
    }
    if (ch === "`") inCode = !inCode;
    if (ch === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

type Align = "left" | "right" | "center";

function tableAligns(sep: string): Align[] {
  return splitTableRow(sep).map((c) => {
    const l = c.startsWith(":");
    const r = c.endsWith(":");
    if (l && r) return "center";
    if (r) return "right";
    return "left";
  });
}

function padCells(cells: Cell[], width: number, align: Align): Cell[] {
  const pad = Math.max(0, width - cells.length);
  const space: Cell = { ch: " ", style: {} };
  if (align === "right") return [...Array<Cell>(pad).fill(space), ...cells];
  if (align === "center") {
    const left = Math.floor(pad / 2);
    return [...Array<Cell>(left).fill(space), ...cells, ...Array<Cell>(pad - left).fill(space)];
  }
  return [...cells, ...Array<Cell>(pad).fill(space)];
}

function renderTable(rows: string[][], aligns: Align[], width: number): MdLine[] {
  const cols = Math.max(...rows.map((r) => r.length));
  const parsed = rows.map((r) =>
    Array.from({ length: cols }, (_, c) => toCells(parseInline(r[c] ?? ""))),
  );
  // header bold
  if (parsed[0]) {
    parsed[0] = parsed[0].map((cell) => cell.map((x) => ({ ch: x.ch, style: { ...x.style, bold: true } })));
  }
  const natural = Array.from({ length: cols }, (_, c) => Math.max(1, ...parsed.map((r) => r[c]!.length)));
  const sepWidth = 3; // " │ "
  const avail = width - sepWidth * (cols - 1);
  const minCol = 3;
  if (avail < cols * minCol) {
    // Too narrow for columns: degrade to "header: value" records.
    return renderTableStacked(rows, width);
  }
  const widths = natural.slice();
  let total = widths.reduce((a, b) => a + b, 0);
  while (total > avail) {
    let widest = 0;
    for (let c = 1; c < cols; c++) if (widths[c]! > widths[widest]!) widest = c;
    if (widths[widest]! <= minCol) break;
    widths[widest] = widths[widest]! - 1;
    total--;
  }
  const frame: Style = { color: MD_COLORS.frame, dim: true };
  const bar = plain(" │ ", frame);
  const lines: MdLine[] = [];
  parsed.forEach((row, r) => {
    const wrapped = row.map((cell, c) => wrapCells(cell, widths[c]!));
    const height = Math.max(...wrapped.map((w) => w.length));
    for (let h = 0; h < height; h++) {
      const cells: Cell[] = [];
      const prefixSpans: MdSpan[] = [];
      const lineCells: Cell[] = [];
      for (let c = 0; c < cols; c++) {
        if (c > 0) lineCells.push(...toCells([bar]));
        const piece = wrapped[c]![h] ?? [];
        lineCells.push(...padCells(piece, widths[c]!, aligns[c] ?? "left"));
      }
      void cells;
      void prefixSpans;
      // trim trailing padding spaces
      while (lineCells.length > 0 && lineCells[lineCells.length - 1]!.ch === " " && !lineCells[lineCells.length - 1]!.style.color) {
        lineCells.pop();
      }
      lines.push(cellsToLine(lineCells));
    }
    if (r === 0) {
      const rule = widths.map((w) => "─".repeat(w)).join("─┼─");
      lines.push(cellsToLine(toCells([plain(rule, frame)])));
    }
  });
  return lines;
}

function renderTableStacked(rows: string[][], width: number): MdLine[] {
  const header = rows[0] ?? [];
  const lines: MdLine[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]!;
    for (let c = 0; c < Math.max(header.length, row.length); c++) {
      const label = header[c] ?? "";
      const spans = [
        ...parseInline(label, { bold: true, dim: true }),
        plain(": ", { dim: true }),
        ...parseInline(row[c] ?? ""),
      ];
      lines.push(...wrapWithPrefixes(spans, width, [], [plain("  ")]));
    }
    if (r < rows.length - 1) lines.push(cellsToLine(toCells([plain("┈".repeat(Math.max(1, Math.min(width, 12))), { dim: true })])));
  }
  if (rows.length === 1) {
    lines.push(...wrapWithPrefixes(parseInline(header.join(" · "), { bold: true }), width, [], []));
  }
  return lines;
}

/* ------------------------------------------------------------------ */
/* Paragraph spacing                                                   */
/* ------------------------------------------------------------------ */

type BlockKind = "para" | "list" | "heading" | "quote" | "table" | "hr" | "code";

/** Sentence-ending punctuation, allowing closing quotes/brackets and emphasis markers after it. */
const SENTENCE_END_RE = /[.!?:\u2026]["'\u201d\u2019\u00bb)\]*_~`]*$/u;

function endsSentence(line: string): boolean {
  return SENTENCE_END_RE.test(line.trimEnd());
}

function blockKind(lines: string[], i: number): BlockKind {
  const line = lines[i]!;
  if (FENCE_RE.test(line)) return "code";
  if (HR_RE.test(line)) return "hr";
  if (HEADING_RE.test(line) && line.trim().startsWith("#")) return "heading";
  if (QUOTE_RE.test(line)) return "quote";
  if (UL_RE.test(line) || OL_RE.test(line)) return "list";
  if (
    isTableRow(line) &&
    i + 1 < lines.length &&
    TABLE_SEP_RE.test(lines[i + 1]!) &&
    lines[i + 1]!.includes("-")
  ) {
    return "table";
  }
  return "para";
}

/**
 * Whether a single newline between two adjacent content lines reads as a
 * paragraph break ("punto y aparte") and deserves a blank line.
 */
function separatesBlocks(prevKind: BlockKind, prevLine: string, kind: BlockKind, line: string): boolean {
  if (prevKind === "list" && kind === "list") return false;
  if (prevKind === "quote" && kind === "quote") return false;
  if (prevKind === "table" && kind === "table") return false;
  // Indented continuation of a list item.
  if (prevKind === "list" && kind === "para" && /^\s{2,}\S/.test(line)) return false;
  if (prevKind === "para" && kind === "para") return endsSentence(prevLine);
  // An unindented line after a list item continues it unless the item finished a sentence.
  if (prevKind === "list" && kind === "para") return endsSentence(prevLine);
  return true;
}

/**
 * Normalise block spacing: exactly one blank line between paragraphs (and
 * between a paragraph and a neighbouring block), none at the start or end.
 * With splitSentences, a single newline after sentence-ending punctuation
 * also counts as a paragraph break. Fenced code is copied verbatim.
 */
export function normalizeParagraphSpacing(text: string, splitSentences: boolean): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let pendingBlank = false;
  let prevKind: BlockKind | null = null;
  let prevLine = "";
  let i = 0;
  const emitContent = (kind: BlockKind, line: string, chunk: string[]) => {
    if (out.length > 0) {
      const separate =
        pendingBlank || (splitSentences && prevKind != null && separatesBlocks(prevKind, prevLine, kind, line));
      if (separate) out.push("");
    }
    out.push(...chunk);
    pendingBlank = false;
    prevKind = kind;
    prevLine = line;
  };
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const chunk = [line];
      i++;
      const fenceChar = marker[0] === "`" ? "`" : "~";
      const closeRe = new RegExp("^ {0,3}" + fenceChar + "{" + marker.length + ",}\\s*$");
      while (i < lines.length && !closeRe.test(lines[i]!)) {
        chunk.push(lines[i]!);
        i++;
      }
      if (i < lines.length) {
        chunk.push(lines[i]!);
        i++;
      }
      emitContent("code", line, chunk);
      continue;
    }
    if (line.trim().length === 0) {
      pendingBlank = true;
      i++;
      continue;
    }
    let kind = blockKind(lines, i);
    if (kind === "para" && prevKind === "table" && !pendingBlank && isTableRow(line)) kind = "table";
    if (kind === "table") {
      const chunk = [line, lines[i + 1]!];
      i += 2;
      while (
        i < lines.length &&
        isTableRow(lines[i]!) &&
        !FENCE_RE.test(lines[i]!) &&
        lines[i]!.trim().length > 0
      ) {
        chunk.push(lines[i]!);
        i++;
      }
      emitContent("table", chunk[chunk.length - 1]!, chunk);
      continue;
    }
    emitContent(kind, line, [line]);
    i++;
  }
  return out.join("\n");
}


/** Render Markdown `text` into styled terminal rows no wider than `width`. */
export function renderMarkdown(
  text: string,
  width: number,
  options: { splitSentenceLines?: boolean } = {},
): MdLine[] {
  const w = Math.max(1, width);
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const src = normalizeParagraphSpacing(normalized, options.splitSentenceLines === true).split("\n");
  const out: MdLine[] = [];
  let i = 0;

  const paragraphLine = (line: string) => {
    out.push(...wrapWithPrefixes(parseInline(line), w, [], []));
  };

  while (i < src.length) {
    const line = src[i]!;

    // fenced code
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1]!;
      const lang = (fence[2] ?? "").trim();
      const body: string[] = [];
      i++;
      const closeRe = new RegExp(`^ {0,3}${marker[0] === "`" ? "`" : "~"}{${marker.length},}\\s*$`);
      while (i < src.length && !closeRe.test(src[i]!)) {
        body.push(src[i]!);
        i++;
      }
      if (i < src.length) i++; // closing fence
      out.push(...renderCodeBlock(body, lang, w));
      continue;
    }

    // table: header row + separator row
    if (isTableRow(line) && i + 1 < src.length && TABLE_SEP_RE.test(src[i + 1]!) && src[i + 1]!.includes("-")) {
      const rows = [splitTableRow(line)];
      const aligns = tableAligns(src[i + 1]!);
      i += 2;
      while (i < src.length && isTableRow(src[i]!) && !FENCE_RE.test(src[i]!)) {
        rows.push(splitTableRow(src[i]!));
        i++;
      }
      out.push(...renderTable(rows, aligns, w));
      continue;
    }

    if (HR_RE.test(line)) {
      out.push(cellsToLine(toCells([plain("─".repeat(w), { color: MD_COLORS.rule, dim: true })])));
      i++;
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading && line.trim().startsWith("#")) {
      const level = heading[1]!.length;
      const content = heading[2] ?? "";
      const style: Style =
        level === 1
          ? { bold: true, underline: true, color: MD_COLORS.heading }
          : { bold: true, color: MD_COLORS.heading };
      out.push(...wrapWithPrefixes(parseInline(content, style), w, [], []));
      i++;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < src.length && QUOTE_RE.test(src[i]!)) {
        quoteLines.push(QUOTE_RE.exec(src[i]!)![1]!);
        i++;
      }
      const bar = plain("│ ", { color: MD_COLORS.quote, dim: true });
      for (const q of quoteLines) {
        const inner = renderMarkdown(q, Math.max(1, w - 2));
        for (const l of inner) {
          const spans = [bar, ...l.spans.map((s) => ({ ...s, italic: true, dim: true }))];
          out.push({ text: spans.map((s) => s.text).join(""), spans });
        }
      }
      continue;
    }

    const ul = UL_RE.exec(line);
    const ol = OL_RE.exec(line);
    if (ul || ol) {
      const indentRaw = (ul ? ul[1] : ol![1]) ?? "";
      const indent = indentRaw.replace(/\t/g, "  ").length;
      const pad = " ".repeat(indent);
      let marker: string;
      let content: string;
      if (ul) {
        marker = "• ";
        content = ul[3]!;
      } else {
        marker = `${ol![2]}${ol![3]} `;
        content = ol![4]!;
      }
      const task = /^\[([ xX])\]\s+(.*)$/.exec(content);
      const markerSpans: MdSpan[] = [plain(pad), plain(marker, { color: MD_COLORS.bullet })];
      if (task) {
        markerSpans.push(plain(task[1] === " " ? "☐ " : "☑ ", { color: MD_COLORS.bullet }));
        content = task[2]!;
      }
      const hang = " ".repeat(markerSpans.reduce((n, s) => n + s.text.length, 0));
      out.push(...wrapWithPrefixes(parseInline(content), w, markerSpans, [plain(hang)]));
      i++;
      continue;
    }

    paragraphLine(line);
    i++;
  }
  return out.length > 0 ? out : [{ text: "", spans: [] }];
}

function renderCodeBlock(body: string[], lang: string, width: number): MdLine[] {
  const frame: Style = { color: MD_COLORS.frame, dim: true };
  const lines: MdLine[] = [];
  const label = lang ? ` ${lang}` : "";
  let header = `╭─${label}`;
  if (header.length > width) header = header.slice(0, width);
  lines.push(cellsToLine(toCells([plain(header, frame)])));
  const prefix = plain("│ ", frame);
  const inner = Math.max(1, width - 2);
  for (const raw of body) {
    const code = raw.replace(/\t/g, "    ");
    const cells = toCells([plain(code)]);
    if (cells.length === 0) {
      lines.push(cellsToLine([], [prefix]));
      continue;
    }
    for (let k = 0; k < cells.length; k += inner) {
      lines.push(cellsToLine(cells.slice(k, k + inner), [prefix]));
    }
  }
  lines.push(cellsToLine(toCells([plain("╰─", frame)])));
  return lines;
}

/** True when any span carries visible styling (used to decide whether to attach spans). */
export function hasStyling(lines: MdLine[]): boolean {
  return lines.some((l) =>
    l.spans.some((s) => s.bold || s.italic || s.strike || s.underline || s.dim || s.color),
  );
}
