import { TOOL_WORKING_MAX_AGE_MS } from "../timing.js";
import type { Agent, ChatTurn, SidebarSection } from "../client/types.js";
import { mentionNames } from "./mentions.js";

/** Same window as tool markers — an unanswered user turn older than this is not "answering". */
export const PENDING_REPLY_MAX_AGE_MS = TOOL_WORKING_MAX_AGE_MS;
export type PickerRow =
  | { kind: "heading"; title: string }
  | { kind: "item"; agent: Agent }
  | { kind: "spacer" };

export function splitRoster(agents: Agent[]): { bots: Agent[]; rooms: Agent[] } {
  const bots: Agent[] = [];
  const rooms: Agent[] = [];
  for (const agent of agents) {
    if (agent.isGroup) rooms.push(agent);
    else bots.push(agent);
  }
  return { bots, rooms };
}

/** Lobby marker: waiting on you wins over an unread count. */
export function agentBadge(agent: Agent): string {
  if (agent.awaitingUser) return "  ● needs you";
  return agent.unreadCount ? `  (${agent.unreadCount} new)` : "";
}

type PickerGroup = { title: string; agents: Agent[] };

/** Sections (or Bots), then channels, with hidden conversations always at the bottom. */
function pickerGroups(agents: Agent[], sections: readonly SidebarSection[]): PickerGroup[] {
  const hidden = agents.filter((agent) => agent.isHiddenFromSidebar === true);
  const { bots, rooms } = splitRoster(agents.filter((agent) => agent.isHiddenFromSidebar !== true));
  const groups: PickerGroup[] = [];

  if (sections.some((section) => section.id !== "__agents__")) {
    const byId = new Map(bots.map((bot) => [bot.id, bot]));
    const named = new Map<string, Agent[]>();
    const used = new Set<string>();
    for (const section of sections) {
      if (section.id === "__agents__") continue;
      const members: Agent[] = [];
      for (const id of section.agentIds) {
        const bot = byId.get(id);
        if (bot && !used.has(id)) {
          members.push(bot);
          used.add(id);
        }
      }
      if (members.length > 0) named.set(section.id, members);
    }

    const unassigned: Agent[] = [];
    const synthetic = sections.find((section) => section.id === "__agents__");
    for (const id of synthetic?.agentIds ?? []) {
      const bot = byId.get(id);
      if (bot && !used.has(id)) {
        unassigned.push(bot);
        used.add(id);
      }
    }
    for (const bot of bots) {
      if (!used.has(bot.id)) {
        unassigned.push(bot);
        used.add(bot.id);
      }
    }

    for (const section of sections) {
      const members = section.id === "__agents__" ? unassigned : named.get(section.id);
      if (members && members.length > 0) {
        groups.push({ title: section.id === "__agents__" ? "Bots" : section.name, agents: members });
      }
    }
    if (!synthetic && unassigned.length > 0) groups.push({ title: "Bots", agents: unassigned });
  } else if (bots.length > 0) {
    groups.push({ title: "Bots", agents: bots });
  }

  if (rooms.length > 0) groups.push({ title: "Channels", agents: rooms });

  if (hidden.length > 0) {
    const byId = new Map(hidden.map((agent) => [agent.id, agent]));
    const ordered: Agent[] = [];
    const used = new Set<string>();
    for (const section of sections) {
      for (const id of section.agentIds) {
        const agent = byId.get(id);
        if (agent && !used.has(id)) {
          ordered.push(agent);
          used.add(id);
        }
      }
    }
    for (const agent of hidden) {
      if (!used.has(agent.id)) {
        ordered.push(agent);
        used.add(agent.id);
      }
    }
    groups.push({ title: "Hidden Bots", agents: ordered });
  }
  return groups;
}

/** The same order as the rendered rows — the order the picker cursor walks. */
export function pickerItems(agents: Agent[], sections: readonly SidebarSection[] = []): Agent[] {
  return pickerGroups(agents, sections).flatMap((group) => group.agents);
}

export function pickerRows(agents: Agent[], sections: readonly SidebarSection[] = []): PickerRow[] {
  const rows: PickerRow[] = [];
  for (const group of pickerGroups(agents, sections)) {
    if (rows.length > 0) {
      rows.push({ kind: "spacer" });
      rows.push({ kind: "spacer" });
    }
    rows.push({ kind: "heading", title: group.title });
    for (const agent of group.agents) rows.push({ kind: "item", agent });
  }
  return rows;
}

export function visiblePickerRows(
  rows: PickerRow[],
  selectedId: string | undefined,
  budget: number,
): PickerRow[] {
  if (budget < 1) return [];
  if (rows.length <= budget) return rows;
  const selected = Math.max(
    0,
    rows.findIndex((row) => row.kind === "item" && row.agent.id === selectedId),
  );
  const maxStart = Math.max(0, rows.length - budget);
  const start = Math.min(Math.max(0, selected - budget + 1), maxStart);
  return rows.slice(start, start + budget);
}

export function memberListLabel(agent: Agent, roster: Agent[] = []): string {
  if (!agent.isGroup) return "";
  const names =
    agent.members && agent.members.length > 0
      ? agent.members.map((member) => member.name)
      : (agent.memberIds ?? []).map((id) => roster.find((row) => row.id === id)?.name ?? id);
  return names.filter((name) => name.trim().length > 0).join(" · ");
}

/** Host listAgents busy flags. No keystroke-level typing API. */
export function isAgentBusy(agent: Agent | undefined): boolean {
  if (!agent) return false;
  return agent.isRunning === true || agent.isComposingMessage === true;
}

function memberName(id: string, focus: Agent, roster: Agent[]): string {
  const fromFocus = focus.members?.find((member) => member.id === id)?.name;
  if (fromFocus?.trim()) return fromFocus.trim();
  const fromRoster = roster.find((row) => row.id === id)?.name;
  if (fromRoster?.trim()) return fromRoster.trim();
  return id;
}

/**
 * Names currently answering in this chat, from listAgents isRunning /
 * isComposingMessage. Rooms use each member's own roster row.
 */
export function busyMemberNames(focus: Agent, roster: Agent[]): string[] {
  const live = roster.find((row) => row.id === focus.id) ?? focus;
  if (!live.isGroup) {
    return isAgentBusy(live) ? [live.name.trim() || "bot"] : [];
  }
  const ids = live.memberIds ?? focus.memberIds ?? [];
  const names: string[] = [];
  for (const id of ids) {
    const row = roster.find((agent) => agent.id === id);
    if (!isAgentBusy(row)) continue;
    const name = memberName(id, live, roster);
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

/** Stable signature so poll can skip setState when busy names did not change. */
export function busyNamesSignature(names: string[]): string {
  return names.join("\0");
}

export function answeringIndicator(names: string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is answering…`;
  return `${names.join(", ")} answering…`;
}

/** @mentions in a room prompt that match known member names. */
export function mentionedMemberNames(text: string, focus: Agent, roster: Agent[]): string[] {
  if (!focus.isGroup) return [];
  const lower = text.toLowerCase();
  const out: string[] = [];
  for (const name of mentionNames(focus, roster)) {
    if (lower.includes(`@${name.toLowerCase()}`) && !out.includes(name)) out.push(name);
  }
  return out;
}

function focusBotName(focus: Agent): string {
  return focus.name.trim() || "bot";
}

const TOOL_SPEAKER_KINDS = new Set(["tool-call", "tool-result", "tool"]);

/**
 * Who should be answering when the transcript tail is a user turn with no
 * assistant reply yet. Uses the fast transcript poll — not listAgents.
 * Requires a recent host/local timestamp so Esc-after-send does not pin
 * "answering" + busy poll forever.
 */
export function pendingReplyMemberNames(
  turns: ChatTurn[],
  focus: Agent,
  roster: Agent[],
  nowMs: number = Date.now(),
): string[] {
  const last = turns.at(-1);
  if (!last || last.role !== "user") return [];
  if (last.timestampMs == null || !Number.isFinite(last.timestampMs)) return [];
  if (nowMs - last.timestampMs > PENDING_REPLY_MAX_AGE_MS) return [];
  if (!focus.isGroup) return [focusBotName(focus)];
  return mentionedMemberNames(last.text, focus, roster);
}

/** Tool / streaming marker at the tail → that speaker (or the 1:1 focus bot) is working. */
export function workingMemberNames(
  turns: ChatTurn[],
  focus: Agent,
  roster: Agent[],
  nowMs: number = Date.now(),
): string[] {
  const last = turns.at(-1);
  if (!last || last.role !== "tool") return [];
  // No host timestamp → do not treat as working (avoids permanent busy + poll churn).
  if (last.timestampMs == null || !Number.isFinite(last.timestampMs)) return [];
  if (nowMs - last.timestampMs > TOOL_WORKING_MAX_AGE_MS) return [];
  if (!focus.isGroup) return [focusBotName(focus)];
  const live = roster.find((row) => row.id === focus.id) ?? focus;
  if (last.speakerId) {
    return [memberName(last.speakerId, live, roster)];
  }
  const name = last.speaker.trim();
  if (!name || name === "assistant" || name === "unknown" || TOOL_SPEAKER_KINDS.has(name)) {
    return [];
  }
  return [name];
}

/**
 * Transcript-fast answering / working names.
 * Pending @mention / 1:1 user reply, else a trailing tool/streaming marker.
 * Does not use roster isRunning — listAgents is too slow and a delayed
 * "X is answering…" feels worse than no indicator (match the app only when we can be timely).
 */
export function answeringMemberNames(
  focus: Agent,
  roster: Agent[],
  turns: ChatTurn[],
  nowMs: number = Date.now(),
): string[] {
  const pending = pendingReplyMemberNames(turns, focus, roster, nowMs);
  if (pending.length > 0) return pending;
  return workingMemberNames(turns, focus, roster, nowMs);
}

function sameActivity(a: Agent["currentActivity"], b: Agent["currentActivity"]): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.kind === b.kind && a.tool === b.tool && a.detail === b.detail && a.target === b.target;
}

function sameList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((value, i) => value === b[i]);
}

function sameMembers(a: Agent["members"], b: Agent["members"]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((member, i) => member.id === b[i]!.id && member.name === b[i]!.name);
}

function sameAgentRow(a: Agent, b: Agent): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.title === b.title &&
    a.isGroup === b.isGroup &&
    Boolean(a.isHiddenFromSidebar) === Boolean(b.isHiddenFromSidebar) &&
    Boolean(a.isRemovedFromSidebar) === Boolean(b.isRemovedFromSidebar) &&
    a.isRunning === b.isRunning &&
    a.isComposingMessage === b.isComposingMessage &&
    a.isRunningTurn === b.isRunningTurn &&
    a.awaitingUser === b.awaitingUser &&
    a.awaitingReason === b.awaitingReason &&
    a.unreadCount === b.unreadCount &&
    a.lastMessageId === b.lastMessageId &&
    a.newestEntryId === b.newestEntryId &&
    a.lastActivityAtMs === b.lastActivityAtMs &&
    sameActivity(a.currentActivity, b.currentActivity) &&
    sameList(a.memberIds, b.memberIds) &&
    sameMembers(a.members, b.members)
  );
}

/**
 * True when two roster snapshots carry the same rows and the same fields the
 * chat and lobby render (names, running / activity / awaiting state, unread
 * markers, members). Lets the live roster poll skip state updates that would
 * only re-render the same screen.
 */
export function sameRoster(a: readonly Agent[], b: readonly Agent[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((row, i) => sameAgentRow(row, b[i]!));
}
