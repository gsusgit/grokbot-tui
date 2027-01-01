import type { Agent, SidebarSection } from "../client/types.js";
import { pickerItems } from "./roster.js";
import { displayWidth, fitText, rowStatus } from "./lobby.js";

/**
 * Bots you can jump between from a chat, in the order the lobby lists them
 * (sidebar sections, then Bots, then Channels). Hidden Bots are left out:
 * they are still reachable from the lobby with Esc.
 */
export function switchableBots(agents: readonly Agent[], sections: readonly SidebarSection[] = []): Agent[] {
  return pickerItems([...agents], sections).filter((agent) => agent.isHiddenFromSidebar !== true);
}

/** Bots opened in this TUI session; they stay in the Ctrl+Shift+←/→ cycle. */
export const visitedBots = new Set<string>();

/**
 * Active bots for Ctrl+Shift+←/→: the open chat, bots opened this session, and bots
 * that need you, are working or have unread messages. Lobby order is kept.
 */
export function activeBots(
  list: readonly Agent[],
  currentId: string,
  visited: ReadonlySet<string> = visitedBots,
): Agent[] {
  return list.filter((agent) => agent.id === currentId || visited.has(agent.id) || rowStatus(agent) !== null);
}

/**
 * Next (+1) or previous (-1) bot in lobby order, wrapping around.
 * When the open chat is not in the list (a hidden bot), next starts at the
 * first bot and previous at the last. Undefined when there is nowhere to go.
 */
export function cycleBot(list: readonly Agent[], currentId: string, direction: 1 | -1): Agent | undefined {
  if (list.length === 0) return undefined;
  const at = list.findIndex((agent) => agent.id === currentId);
  if (at < 0) return direction === 1 ? list[0] : list[list.length - 1];
  if (list.length === 1) return undefined;
  return list[(at + direction + list.length) % list.length];
}

type KeyFlags = { ctrl?: boolean; meta?: boolean; shift?: boolean; leftArrow?: boolean; rightArrow?: boolean };

/**
 * Ctrl+Shift+Left / Ctrl+Shift+Right: previous / next bot. (Alt+arrows and
 * Alt+digits are taken by tmux; Ctrl+arrows move by word in the prompt.)
 * Legacy terminals send ESC [ 1 ; 6 D|C (Ink: ctrl + shift + arrow);
 * kitty / csi-u may add an event type: ESC [ 1 ; 6 : 1 D.
 */
export function botCycleDirection(input: string, key: KeyFlags): 1 | -1 | null {
  if (key.meta) return null;
  const seq = /^(?:\x1b)?\[1;6(?::\d+)?([DC])$/.exec(input);
  if (seq) return seq[1] === "D" ? -1 : 1;
  if (!key.ctrl || !key.shift) return null;
  if (key.leftArrow) return -1;
  if (key.rightArrow) return 1;
  return null;
}

export type AttentionTone = "needs" | "unread";

export type AttentionItem = {
  id: string;
  name: string;
  tone: AttentionTone;
  text: string;
};

/**
 * Other bots that need you (open question / awaiting) or have unread messages,
 * in lobby order. `agents` should already have the lobby read overlay applied.
 * Same priority as the lobby row status: needs you wins over unread.
 */
export function attentionItems(
  agents: readonly Agent[],
  sections: readonly SidebarSection[],
  currentId: string,
): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const agent of switchableBots(agents, sections)) {
    if (agent.id === currentId) continue;
    const name = agent.name.trim() || "bot";
    if (agent.awaitingUser) {
      out.push({ id: agent.id, name, tone: "needs", text: `${name} needs you` });
    } else if ((agent.unreadCount ?? 0) > 0) {
      out.push({ id: agent.id, name, tone: "unread", text: `${name} ${agent.unreadCount} new` });
    }
  }
  return out;
}

export const SWITCH_HINT = "Ctrl+Shift+←/→ switch bots";
export const SWITCH_HINT_SHORT = "Ctrl+Shift+←/→ switch";
export const SWITCHER_HINT = "Ctrl+O bots";

export type AttentionSegment = { text: string; tone: AttentionTone | "dim" };

/**
 * Footer attention line as colored segments, fitted to `width` cells.
 * Nothing waiting: a quiet dim "Ctrl+Shift+←/→ switch bots · Ctrl+O bots".
 * Otherwise: "● Carmela needs you · ● Traktor 2 new · Ctrl+Shift+←/→ switch · Ctrl+O bots";
 * bots that do not fit collapse into a dim "+N".
 * The Ctrl+O hint is dropped first when space runs out, leaving the rest as it was.
 */
export function attentionSegments(items: readonly AttentionItem[], width: number): AttentionSegment[] {
  const out = baseAttentionSegments(items, width);
  const last = out[out.length - 1];
  const hasSwitchHint = items.length === 0 ? last?.text === SWITCH_HINT : width >= 60;
  const extra = " · " + SWITCHER_HINT;
  const used = out.reduce((sum, segment) => sum + displayWidth(segment.text), 0);
  if (hasSwitchHint && used + displayWidth(extra) <= width) out.push({ text: extra, tone: "dim" });
  return out;
}

function baseAttentionSegments(items: readonly AttentionItem[], width: number): AttentionSegment[] {
  if (items.length === 0) return [{ text: fitText(SWITCH_HINT, Math.max(1, width)), tone: "dim" }];
  const sep = " · ";
  const hint: AttentionSegment = { text: SWITCH_HINT_SHORT, tone: "dim" };
  const hintCost = displayWidth(sep) + displayWidth(SWITCH_HINT_SHORT);
  const withHint = width >= 60;
  const budget = withHint ? width - hintCost : width;
  const out: AttentionSegment[] = [];
  let used = 0;
  let shown = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const piece = `● ${item.text}`;
    const cost = displayWidth(piece) + (shown > 0 ? displayWidth(sep) : 0);
    const remaining = items.length - i - 1;
    const moreCost = remaining > 0 ? displayWidth(sep) + displayWidth(`+${remaining}`) : 0;
    if (used + cost + moreCost > budget) break;
    if (shown > 0) out.push({ text: sep, tone: "dim" });
    out.push({ text: piece, tone: item.tone });
    used += cost;
    shown += 1;
  }
  if (shown === 0) {
    // Not even the first bot fits: truncate its name.
    const first = items[0]!;
    out.push({ text: fitText(`● ${first.text}`, Math.max(1, budget)), tone: first.tone });
    shown = 1;
  }
  const hidden = items.length - shown;
  if (hidden > 0) out.push({ text: `${sep}+${hidden}`, tone: "dim" });
  if (withHint) out.push({ text: sep, tone: "dim" }, hint);
  return out;
}
