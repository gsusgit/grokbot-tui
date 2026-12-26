/**
 * Local read watermarks for the lobby unread badges.
 *
 * Opening a chat in grok-tui marks it read on the host (`setAgentUnread`), but the
 * roster can lag, the write can fail, and a restart must still remember what was
 * read here. So each chat read in the TUI also records the roster's "newest message"
 * marker and unread count at that moment, in the grok-tui cache dir
 * (`$XDG_CACHE_HOME/grok-tui` or `~/.cache/grok-tui`). The lobby then shows 0 for
 * that chat until the host reports a genuinely newer message. Never stores tokens.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { rosterCacheDir, type RosterCacheIo } from "./rosterCache.js";
import type { Agent, ChatTurn } from "./types.js";

const VERSION = 1;

export type ReadMark = {
  /** Roster `lastMessageId` / `newestEntryId` when the chat was read here. */
  marker?: string;
  /** Roster `lastActivityAt` when the chat was read here. */
  activityAtMs?: number;
  /** Last transcript entry shown when the chat was read here. */
  tailEntryId?: string;
  /** Server unread count when the chat was read here (baseline for hosts without markers). */
  unreadCount: number;
  /** The host accepted `setAgentUnread` for this read. */
  serverAck: boolean;
  readAtMs: number;
};

export type ReadMarks = Record<string, ReadMark>;

export type ReadStateIo = RosterCacheIo;

/** The mock host keeps watermarks in memory only, so mock runs and tests never write the real cache. */
export const MEMORY_READ_STATE_KEY = "mock";
const memoryMarks = new Map<string, ReadMarks>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

export function readStatePath(key: string, io: ReadStateIo = {}): string {
  const safe = key.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "default";
  return join(rosterCacheDir(io), `read-state-${safe}.json`);
}

function asMark(value: unknown): ReadMark | undefined {
  if (!isRecord(value)) return undefined;
  const mark: ReadMark = {
    unreadCount: typeof value.unreadCount === "number" && value.unreadCount > 0 ? Math.floor(value.unreadCount) : 0,
    serverAck: value.serverAck === true,
    readAtMs: typeof value.readAtMs === "number" && Number.isFinite(value.readAtMs) ? value.readAtMs : 0,
  };
  if (typeof value.marker === "string" && value.marker) mark.marker = value.marker;
  if (typeof value.activityAtMs === "number" && Number.isFinite(value.activityAtMs)) mark.activityAtMs = value.activityAtMs;
  if (typeof value.tailEntryId === "string" && value.tailEntryId) mark.tailEntryId = value.tailEntryId;
  return mark;
}

/** Saved watermarks for this gateway key. Missing or corrupt file → {}. Never throws. */
export function loadReadMarks(key: string, io: ReadStateIo = {}): ReadMarks {
  if (key === MEMORY_READ_STATE_KEY && !io.cacheDir) return structuredClone(memoryMarks.get(key) ?? {});
  const path = readStatePath(key, io);
  const exists = io.existsSync ?? existsSync;
  if (!exists(path)) return {};
  try {
    const read = io.readFileSync ?? readFileSync;
    const raw = JSON.parse(read(path, "utf8")) as unknown;
    if (!isRecord(raw) || raw.version !== VERSION || !isRecord(raw.agents)) return {};
    const out: ReadMarks = {};
    for (const [id, value] of Object.entries(raw.agents)) {
      const mark = asMark(value);
      if (id && mark) out[id] = mark;
    }
    return out;
  } catch {
    return {};
  }
}

/** Persist watermarks atomically. Never throws. */
export function saveReadMarks(key: string, marks: ReadMarks, io: ReadStateIo = {}): boolean {
  if (key === MEMORY_READ_STATE_KEY && !io.cacheDir) {
    memoryMarks.set(key, structuredClone(marks));
    return true;
  }
  try {
    const dir = rosterCacheDir(io);
    const exists = io.existsSync ?? existsSync;
    const lstat = io.lstatSync ?? lstatSync;
    const mkdir = io.mkdirSync ?? mkdirSync;
    const unlink = io.unlinkSync ?? unlinkSync;
    const rename = io.renameSync ?? renameSync;
    if (exists(dir)) {
      const dirStat = lstat(dir);
      if (!dirStat.isDirectory() && !dirStat.isSymbolicLink()) return false;
    }
    mkdir(dir, { recursive: true, mode: 0o700 });
    const path = readStatePath(key, io);
    if (exists(path) && lstat(path).isSymbolicLink()) unlink(path);
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    const write = io.writeFileSync ?? writeFileSync;
    write(tmp, `${JSON.stringify({ version: VERSION, savedAtMs: Date.now(), agents: marks })}\n`, { mode: 0o600 });
    rename(tmp, path);
    return true;
  } catch {
    return false;
  }
}

/** Roster "newest message" marker, when the host sends one. */
export function rosterMarker(agent: Agent): string | undefined {
  return agent.newestEntryId ?? agent.lastMessageId;
}

/** Last real transcript entry (tool/streaming markers skipped). */
export function transcriptTailId(turns: ChatTurn[]): string | undefined {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (!turn || turn.role === "tool") continue;
    return turn.entryId ?? turn.id;
  }
  return undefined;
}

function withUnread(agent: Agent, count: number): Agent {
  if ((agent.unreadCount ?? 0) === count) return agent;
  const next = { ...agent };
  if (count > 0) next.unreadCount = count;
  else delete next.unreadCount;
  return next;
}

/**
 * Unread count to show for a chat that was read in the TUI.
 * - Host says 0 → 0.
 * - Roster marker unchanged since the read → nothing new → 0 (even if the host count is stale).
 * - Marker moved on → newer messages: the host count when the host accepted the read
 *   (it restarted counting from 0), otherwise the growth over the baseline.
 */
export function displayedUnread(agent: Agent, mark: ReadMark | undefined): number {
  const server = agent.unreadCount ?? 0;
  if (!mark || server <= 0) return server;
  const marker = rosterMarker(agent);
  if (marker && mark.marker) {
    if (marker === mark.marker) return 0;
    if (mark.serverAck) return server;
    return server > mark.unreadCount ? server - mark.unreadCount : server;
  }
  if (agent.lastActivityAtMs != null && mark.activityAtMs != null) {
    if (agent.lastActivityAtMs <= mark.activityAtMs) return 0;
    if (mark.serverAck) return server;
    return server > mark.unreadCount ? server - mark.unreadCount : server;
  }
  // No marker from the host: fall back to the unread baseline.
  if (server <= mark.unreadCount) return 0;
  return mark.serverAck ? server : server - mark.unreadCount;
}

/** Apply saved watermarks to a roster for display. */
export function applyReadMarks(agents: Agent[], marks: ReadMarks): Agent[] {
  return agents.map((agent) => withUnread(agent, displayedUnread(agent, marks[agent.id])));
}

/**
 * Record that a chat was read in the TUI up to the given roster row / transcript tail.
 * Keeps `serverAck` once the host accepted a read of the same position.
 */
export function noteRead(
  marks: ReadMarks,
  agent: Agent,
  options: { tailEntryId?: string; serverAck?: boolean; nowMs?: number } = {},
): ReadMarks {
  const prev = marks[agent.id];
  const marker = rosterMarker(agent);
  const samePosition =
    prev != null &&
    (marker && prev.marker ? prev.marker === marker : true) &&
    (options.tailEntryId && prev.tailEntryId ? prev.tailEntryId === options.tailEntryId : true) &&
    (agent.lastActivityAtMs != null && prev.activityAtMs != null ? agent.lastActivityAtMs <= prev.activityAtMs : true);
  const mark: ReadMark = {
    unreadCount: agent.unreadCount ?? 0,
    serverAck: options.serverAck === true || (samePosition && prev?.serverAck === true),
    readAtMs: options.nowMs ?? Date.now(),
  };
  if (marker) mark.marker = marker;
  else if (prev?.marker) mark.marker = prev.marker;
  if (agent.lastActivityAtMs != null) mark.activityAtMs = agent.lastActivityAtMs;
  else if (prev?.activityAtMs != null) mark.activityAtMs = prev.activityAtMs;
  const tail = options.tailEntryId ?? prev?.tailEntryId;
  if (tail) mark.tailEntryId = tail;
  return { ...marks, [agent.id]: mark };
}

/** When the host reports a chat as read, remember that so a later stale count cannot resurrect the badge. */
export function pruneReadMarks(marks: ReadMarks, agents: Agent[]): ReadMarks {
  let changed = false;
  const next = { ...marks };
  for (const agent of agents) {
    const mark = next[agent.id];
    if (!mark || (agent.unreadCount ?? 0) > 0) continue;
    if (!mark.serverAck) {
      next[agent.id] = { ...mark, serverAck: true };
      changed = true;
    }
  }
  return changed ? next : marks;
}
