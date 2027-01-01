import type { Agent, SidebarSection } from "../client/types.js";
import { pickerItems } from "./roster.js";
import { switchableBots } from "./botSwitch.js";

/** Ctrl+O opens / closes the quick bot switcher. */
export const SWITCHER_SHORTCUT_LABEL = "Ctrl+O";

export type SwitcherEntry = {
  agent: Agent;
  /** Hidden from the sidebar: only listed when the filter matches it, and drawn dimmed. */
  hidden: boolean;
};

/** Lowercase and strip accents so "diseno" matches "Diseño". */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase();
}

/**
 * Case- and accent-insensitive match: every whitespace-separated word of the
 * query is a substring of the name.
 */
export function matchesBotQuery(name: string, query: string): boolean {
  const hay = foldText(name);
  const words = foldText(query).split(/\s+/).filter(Boolean);
  return words.every((word) => hay.includes(word));
}

/**
 * Bots listed by the switcher: lobby order without Hidden Bots; with a filter,
 * only matching bots, plus matching hidden bots at the end.
 */
export function switcherEntries(
  agents: readonly Agent[],
  sections: readonly SidebarSection[],
  query: string,
): SwitcherEntry[] {
  const visible = switchableBots(agents, sections);
  if (!query.trim()) return visible.map((agent) => ({ agent, hidden: false }));
  const out: SwitcherEntry[] = visible
    .filter((agent) => matchesBotQuery(agent.name, query))
    .map((agent) => ({ agent, hidden: false }));
  for (const agent of pickerItems([...agents], sections)) {
    if (agent.isHiddenFromSidebar === true && matchesBotQuery(agent.name, query)) {
      out.push({ agent, hidden: true });
    }
  }
  return out;
}

/** Move the selection by `delta`, wrapping around. */
export function moveSwitcherSelection(index: number, count: number, delta: number): number {
  if (count <= 0) return 0;
  const at = Math.max(0, Math.min(index, count - 1));
  return (((at + delta) % count) + count) % count;
}

/** First visible row so `selected` stays inside a window of `rows` rows. */
export function switcherWindowStart(count: number, selected: number, rows: number, previousStart = 0): number {
  if (rows <= 0 || count <= rows) return 0;
  let start = Math.max(0, Math.min(previousStart, count - rows));
  if (selected < start) start = selected;
  if (selected >= start + rows) start = selected - rows + 1;
  return Math.max(0, Math.min(start, count - rows));
}

/** Initial selection: the open bot if listed, else the first row. */
export function initialSwitcherSelection(entries: readonly SwitcherEntry[], currentId: string): number {
  const at = entries.findIndex((entry) => entry.agent.id === currentId);
  return at >= 0 ? at : 0;
}

/** Popup width: about 50 columns, never wider than the pane minus 4. */
export function switcherWidth(paneWidth: number): number {
  return Math.max(16, Math.min(50, paneWidth - 4));
}

/**
 * Rows available for bot rows: popup = top border + filter + list + bottom border,
 * inside the transcript area.
 */
export function switcherListRows(transcriptRows: number, count: number): number {
  const room = Math.max(1, transcriptRows - 3);
  return Math.max(1, Math.min(count, room));
}
