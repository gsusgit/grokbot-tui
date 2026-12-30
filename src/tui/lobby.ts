import { eastAsianWidth } from "get-east-asian-width";
import type { Agent } from "../client/types.js";
import { isAgentBusy, type PickerRow } from "./roster.js";

/** Terminal cells occupied by plain text (no ANSI codes). */
export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code === 0x200d || (code >= 0x0300 && code <= 0x036f) || (code >= 0xfe00 && code <= 0xfe0f)) continue;
    if (code < 0x20 || (code >= 0x7f && code < 0xa0)) continue;
    width += eastAsianWidth(code) === 2 ? 2 : 1;
  }
  return width;
}

/** Cut plain text to at most `max` cells, adding an ellipsis when something was removed. */
export function fitText(text: string, max: number): string {
  if (max <= 0) return "";
  if (displayWidth(text) <= max) return text;
  if (max === 1) return "…";
  let out = "";
  let width = 0;
  for (const char of text) {
    const w = displayWidth(char);
    if (width + w > max - 1) break;
    out += char;
    width += w;
  }
  return out + "…";
}

export function padEnd(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - displayWidth(text)));
}

export function padStart(text: string, width: number): string {
  return " ".repeat(Math.max(0, width - displayWidth(text))) + text;
}

/** Compact GROK BOT wordmark. The final T occupies only the first four cells on its lower rows. */
export const WORDMARK: readonly string[] = [
  "▄█▀▀▀▄ ██▀▀█▄ ▄█▀▀█▄ ██ ▄█▀   ██▀▀█▄ ▄█▀▀█▄ ▀▀██▀▀",
  "██ ▄▄▄ ██▄▄█▀ ██  ██ ████     ██▀▀█▄ ██  ██   ██",
  "▀█▄▄█▀ ██ ▀█▄ ▀█▄▄█▀ ██ ▀█▄   ██▄▄█▀ ▀█▄▄█▀   ██",
];
export const WORDMARK_WIDTH = displayWidth(WORDMARK[0]!);

/** Centered, borderless header followed by one blank row above the bots container. */
export function lobbyHeader(metrics: LobbyMetrics): string[] {
  const content = metrics.compact ? ["GROK BOT"] : WORDMARK;
  const contentWidth = metrics.compact ? displayWidth("GROK BOT") : WORDMARK_WIDTH;
  const left = Math.max(0, Math.floor((metrics.width - contentWidth) / 2));
  return [
    ...content.map((line) => padEnd(" ".repeat(left) + fitText(line, metrics.width - left), metrics.width)),
    " ".repeat(metrics.width),
  ];
}

export type LobbyMetrics = {
  width: number;
  height: number;
  compact: boolean;
  /** Rows taken by the borderless header, including the blank row below it. */
  headerHeight: number;
  footerHeight: number;
  /** Rows taken by the bots container, borders included. */
  listHeight: number;
  /** Roster rows that fit inside the bots container. */
  innerList: number;
  /** Cells inside the container borders and its one-cell side padding. */
  inner: number;
};

export const LOBBY_FOOTER_HEIGHT = 1;
export const FULL_HEADER_HEIGHT = WORDMARK.length + 1;
export const COMPACT_HEADER_HEIGHT = 2;

/**
 * Vertical budget of the lobby. Header + container + footer always add up to
 * the terminal height, and the container keeps its two border rows.
 */
export function lobbyMetrics(columns: number, rows: number): LobbyMetrics {
  const width = Math.max(40, columns || 80);
  const height = Math.max(12, rows || 24);
  const compact = height < 20 || width < WORDMARK_WIDTH + 4;
  const headerHeight = compact ? COMPACT_HEADER_HEIGHT : FULL_HEADER_HEIGHT;
  const listHeight = Math.max(3, height - headerHeight - LOBBY_FOOTER_HEIGHT);
  return {
    width,
    height,
    compact,
    headerHeight,
    footerHeight: LOBBY_FOOTER_HEIGHT,
    listHeight,
    innerList: Math.max(1, listHeight - 2),
    inner: Math.max(8, width - 4),
  };
}

export type RowStatus = { text: string; tone: "needs" | "working" | "unread" } | null;

/** Right-aligned status of a lobby row. Waiting on you wins, then working, then unread. */
export function rowStatus(agent: Agent): RowStatus {
  if (agent.awaitingUser) return { text: "● needs you", tone: "needs" };
  const unread = agent.unreadCount ? `${agent.unreadCount} new` : "";
  if (isAgentBusy(agent)) return { text: unread ? `working · ${unread}` : "working", tone: "working" };
  if (unread) return { text: unread, tone: "unread" };
  return null;
}

/** Number of conversations under each heading row (until the next heading). */
export function headingCounts(rows: readonly PickerRow[]): Map<number, number> {
  const counts = new Map<number, number>();
  let current = -1;
  rows.forEach((row, index) => {
    if (row.kind === "heading") {
      current = index;
      counts.set(index, 0);
    } else if (row.kind === "item" && current >= 0) {
      counts.set(current, (counts.get(current) ?? 0) + 1);
    }
  });
  return counts;
}

/** "── Carmela · 5 ─────────" fitted to `width` cells. */
export function sectionRule(title: string, count: number, width: number): string {
  const label = `${title} · ${count}`;
  const head = "── ";
  const tailRoom = width - displayWidth(head) - displayWidth(label) - 1;
  if (tailRoom < 0) return fitText(`${head}${label}`, width);
  return `${head}${label} ${"─".repeat(tailRoom)}`;
}

export type FrameTitle = { left: string; right: string };

/**
 * Top border of the bots container with the title set into it:
 * "╭─ Pick a bot ───────────── 3/12 ↓ ─╮". Always exactly `width` cells.
 */
export function frameTop(width: number, title: string, right: string): string {
  const w = Math.max(4, width);
  const left = `╭─ ${title} `;
  let tail = right ? ` ${right} ─╮` : "─╮";
  let fill = w - displayWidth(left) - displayWidth(tail);
  if (fill < 1 && right) {
    tail = "─╮";
    fill = w - displayWidth(left) - displayWidth(tail);
  }
  if (fill < 0) {
    const short = fitText(left, w - 2);
    return short + "─".repeat(Math.max(0, w - 1 - displayWidth(short))) + "╮";
  }
  return left + "─".repeat(fill) + tail;
}

export function frameBottom(width: number): string {
  const w = Math.max(2, width);
  return "╰" + "─".repeat(w - 2) + "╯";
}

/** Position label for the container title, with arrows when rows are hidden above / below. */
export function scrollLabel(position: number, total: number, above: boolean, below: boolean): string {
  if (total === 0) return "";
  return `${above ? "↑ " : ""}${position}/${total}${below ? " ↓" : ""}`;
}

/** Index of the first visible roster row, mirroring visiblePickerRows. */
export function pickerWindowStart(rows: readonly PickerRow[], selectedId: string | undefined, budget: number): number {
  if (budget < 1 || rows.length <= budget) return 0;
  const selected = Math.max(
    0,
    rows.findIndex((row) => row.kind === "item" && row.agent.id === selectedId),
  );
  const maxStart = Math.max(0, rows.length - budget);
  return Math.min(Math.max(0, selected - budget + 1), maxStart);
}
