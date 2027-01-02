import type { Agent, AgentActivity, ChatTurn } from "../client/types.js";
import { cardLine } from "../client/cards.js";
import { answeringMemberNames, isAgentBusy } from "./roster.js";

/**
 * What the open chat's bot is doing, for the line above the prompt and the
 * corner status. `needs-you` wins over `working`.
 */
export type ChatPresence =
  | { kind: "idle" }
  | { kind: "working"; text: string }
  | { kind: "needs-you"; text: string };

export const IDLE_PRESENCE: ChatPresence = { kind: "idle" };

/**
 * Rows the activity line takes above the prompt while it is visible:
 * 1 blank row above + the line itself + 1 blank row below.
 */
export const ACTIVITY_LINE_ROWS = 3;

export const WORKING_FALLBACK = "Working…";
export const THINKING_FALLBACK = "Thinking…";
export const NEEDS_YOU_FALLBACK = "Needs you";

/** Spinner frames for the working line (advanced by the chat on a timer). */
export const WORKING_SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;
export const WORKING_SPINNER_MS = 150;
/**
 * Gap between roster polls while a chat is open and at least one bot is active.
 * listAgents returns in ~0.4s on the desktop gateway, so a short gap keeps
 * `currentActivity` / running state live.
 */
export const ROSTER_LIVE_POLL_MS = 1_500;
/** Slower roster poll cadence when the chat and all known bots are idle. */
export const ROSTER_IDLE_POLL_MS = 4_000;

export function rosterPollDelayMs(roster: readonly Agent[], chatBusy: boolean): number {
  if (chatBusy || roster.some((row) => row.isRunning === true)) {
    return ROSTER_LIVE_POLL_MS;
  }
  return ROSTER_IDLE_POLL_MS;
}

export function workingSpinnerFrame(tick: number): string {
  const n = WORKING_SPINNER_FRAMES.length;
  return WORKING_SPINNER_FRAMES[((tick % n) + n) % n]!;
}

/** Longest activity text kept; the row truncates to the terminal width anyway. */
const MAX_ACTIVITY_CHARS = 160;

function clip(text: string): string {
  const line = cardLine(text);
  return line.length > MAX_ACTIVITY_CHARS ? `${line.slice(0, MAX_ACTIVITY_CHARS - 1)}…` : line;
}

/**
 * Human text for host `currentActivity`, following the desktop app:
 * `thinking` → Thinking…, a `SetStatus` tool → its `detail` (the bot's own
 * progress phrase, e.g. "mejorando el auto-tagger"), anything else → Working….
 * Raw tool names are never shown.
 */
export function activityText(activity: AgentActivity | undefined): string | undefined {
  if (!activity) return undefined;
  if (activity.kind === "thinking") return THINKING_FALLBACK;
  if (activity.tool === "SetStatus" && activity.detail) {
    const detail = clip(activity.detail.replace(/^is\s+/i, ""));
    if (detail) return detail;
  }
  return undefined;
}

/**
 * The polled roster row is authoritative once the roster lists the bot: the
 * `focus` agent is the snapshot from when the chat was opened and would keep a
 * stale `isRunning` / `awaitingUser` forever.
 */
function liveRow(focus: Agent, roster: Agent[]): Agent {
  return roster.find((row) => row.id === focus.id) ?? focus;
}

function staleFocus(focus: Agent, roster: Agent[]): Agent | undefined {
  return roster.some((row) => row.id === focus.id) ? undefined : focus;
}

function isWorkingRow(agent: Agent | undefined): boolean {
  if (!agent) return false;
  return isAgentBusy(agent) || agent.isRunningTurn === true || agent.currentActivity != null;
}

/** Pending card in the transcript tail that waits on the user, with its summary. */
export function pendingCardSummary(turns: ChatTurn[]): string | null {
  // Only cards after the user's latest message can still be waiting on them.
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i];
    if (!turn) continue;
    if (turn.role === "user") return null;
    const card = turn.card;
    if (!card) continue;
    if (card.kind === "question" && card.state === "open") {
      const prompt = clip(card.prompt);
      return prompt ? `Question: ${prompt}` : "Question waiting for your answer";
    }
    if (card.kind === "approval" && card.status === "pending") {
      const summary = clip(card.summary);
      return summary ? `Approval needed: ${summary}` : "Approval needed";
    }
    if (card.kind === "notice" && /^(Permission to use your computer|Secret requested|Connector card)/.test(card.text)) {
      return clip(card.text.split("\n")[0] ?? "") || NEEDS_YOU_FALLBACK;
    }
  }
  return null;
}

function needsYou(
  focus: Agent,
  roster: Agent[],
  turns: ChatTurn[],
): { waiting: boolean; text: string } {
  const live = liveRow(focus, roster);
  const card = pendingCardSummary(turns);
  const members = live.isGroup ? (live.memberIds ?? focus.memberIds ?? []) : [];
  const waitingMember = members
    .map((id) => roster.find((row) => row.id === id))
    .find((row) => row?.awaitingUser === true);
  const opened = staleFocus(focus, roster);
  const waiting =
    live.awaitingUser === true || opened?.awaitingUser === true || card != null || waitingMember != null;
  if (!waiting) return { waiting: false, text: "" };
  const reason = live.awaitingReason ?? opened?.awaitingReason ?? waitingMember?.awaitingReason;
  const detail = reason ? clip(reason) : card;
  if (!detail) return { waiting: true, text: NEEDS_YOU_FALLBACK };
  if (waitingMember && !live.awaitingReason && !card) {
    return { waiting: true, text: `${NEEDS_YOU_FALLBACK} · ${waitingMember.name}: ${detail}` };
  }
  return { waiting: true, text: `${NEEDS_YOU_FALLBACK} · ${detail}` };
}

function workingText(focus: Agent, roster: Agent[], turns: ChatTurn[], nowMs: number): string | null {
  const live = liveRow(focus, roster);
  if (!live.isGroup) {
    const fromRoster = isWorkingRow(live) || isWorkingRow(staleFocus(focus, roster));
    const fromTranscript = answeringMemberNames(focus, roster, turns, nowMs).length > 0;
    if (!fromRoster && !fromTranscript) return null;
    return activityText(live.currentActivity ?? staleFocus(focus, roster)?.currentActivity) ?? WORKING_FALLBACK;
  }
  const ids = live.memberIds ?? focus.memberIds ?? [];
  const busy = ids
    .map((id) => roster.find((row) => row.id === id))
    .filter((row): row is Agent => isWorkingRow(row));
  const transcriptNames = answeringMemberNames(focus, roster, turns, nowMs);
  if (busy.length === 0 && transcriptNames.length === 0 && !isWorkingRow(live)) return null;
  if (busy.length === 1) {
    const only = busy[0]!;
    const what = activityText(only.currentActivity) ?? WORKING_FALLBACK;
    return `${only.name.trim() || "bot"}: ${what}`;
  }
  if (busy.length > 1) {
    return `${busy.map((row) => row.name.trim() || "bot").join(", ")}: ${WORKING_FALLBACK}`;
  }
  if (transcriptNames.length > 0) return `${transcriptNames.join(", ")}: ${WORKING_FALLBACK}`;
  return activityText(live.currentActivity) ?? WORKING_FALLBACK;
}

/**
 * Presence of the open chat.
 * - needs-you: host `awaitingUserResponse`, or an open question / pending approval /
 *   permission card after the user's latest message.
 * - working: host `isRunning` / `isRunningTurn` / `isComposingMessage` /
 *   `currentActivity` on the bot (or a room member), or the transcript-tail
 *   answering heuristic (fresh user turn with no reply yet, trailing tool marker).
 */
export function chatPresence(
  focus: Agent,
  roster: Agent[],
  turns: ChatTurn[],
  nowMs: number = Date.now(),
): ChatPresence {
  const needs = needsYou(focus, roster, turns);
  if (needs.waiting) return { kind: "needs-you", text: needs.text };
  const working = workingText(focus, roster, turns, nowMs);
  if (working != null) return { kind: "working", text: working };
  return IDLE_PRESENCE;
}

export type CornerTone = "dim" | "accent" | "warning" | "danger";

export type CornerStatus = {
  label: string;
  tone: CornerTone;
};

/**
 * Corner status label + tone. Priority: error > loading > needs you (danger/red)
 * > working (warning/yellow) > sending > idle.
 */
export function cornerStatus(
  statusKind: string,
  presence: ChatPresence,
  isGroup = false,
): CornerStatus {
  if (statusKind === "error") return { label: "error", tone: "danger" };
  if (statusKind === "loading") return { label: "loading", tone: "accent" };
  if (presence.kind === "needs-you") return { label: "needs you", tone: "danger" };
  if (presence.kind === "working") return { label: "working", tone: "warning" };
  if (statusKind === "sending") return { label: isGroup ? "sent" : "waiting", tone: "accent" };
  return { label: "idle", tone: "dim" };
}

/** Ink color for a corner tone; undefined keeps the terminal foreground. */
export function cornerToneColor(tone: CornerTone, accent: string): string | undefined {
  switch (tone) {
    case "warning":
      return "yellow";
    case "danger":
      return "red";
    case "accent":
      return accent;
    default:
      return undefined;
  }
}


/**
 * Working / needs-you label with the first letter uppercased, so a bot's own
 * progress phrase ("mejorando el auto-tagger") reads as a sentence.
 * Leading non-letters (quotes, bullets, digits) are skipped; the rest is untouched.
 */
export function capitalizeLabel(text: string): string {
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!;
    if (/\p{L}/u.test(ch)) {
      const upper = ch.toLocaleUpperCase();
      if (upper !== ch) chars[i] = upper;
      return chars.join("");
    }
  }
  return text;
}

export function activityLineRows(presence: ChatPresence): number {
  return presence.kind === "idle" ? 0 : ACTIVITY_LINE_ROWS;
}
