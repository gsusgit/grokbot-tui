import { Box, Text, useApp, useInput, useStdout, useWindowSize } from "ink";
import { setTimeout as delay } from "node:timers/promises";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  applyReadMarks,
  loadReadMarks,
  noteRead,
  rosterMarker,
  saveReadMarks,
  transcriptTailId,
} from "../client/readState.js";
import type { Agent, ChatTurn, HostClient, SidebarSection } from "../client/types.js";
import { HostClientError } from "../client/types.js";
import { errorMessage } from "../redact.js";
import { ROSTER_LIVE_POLL_MS } from "./presence.js";
import { isTranscriptPollBusy, nextUnchangedPollTicks, transcriptPollDelayMs } from "../timing.js";
import {
  composeInnerHeight,
  FOOTER_HINT,
  handleComposeKey,
  insertAt,
  composeDisplayLine,
  layoutCompose,
  splitLineAtCaret,
  visibleComposeWindow,
} from "./compose.js";
import { parseChatCommand, type ChatCommand } from "./commands.js";
import {
  adjustScrollOffset,
  applyScrollDelta,
  chromeRows,
  HEADER_ROWS,
  COMPOSE_PAD_Y,
  innerWidth,
  isFullPictureRun,
  TRANSCRIPT_JUSTIFY,
  transcriptInnerHeight,
  transcriptPadBottom,
  turnsToRows,
  visibleTranscript,
  speakerColor,
  type TranscriptRow,
} from "./layout.js";
import { IMAGE_CELL_ROWS, imagePlaceholder, supportsKittyGraphics } from "./images.js";
import { loadUserBlockTheme, userSpanColor, type UserBlockTheme } from "./theme.js";
import { USER_BLOCK_PAD_LEFT, USER_BLOCK_PAD_X } from "./layout.js";
import { Picture } from "./Picture.js";
import {
  consumeMouseInput,
  DISABLE_MOUSE,
  ENABLE_MOUSE,
  scrollDeltaForButton,
} from "./mouse.js";
import {
  completeMention,
  filterMentions,
  MAX_VISIBLE_MENTIONS,
  mentionMenuOpen,
  mentionNames,
  mentionQuery,
  visibleMentions,
  wrapMentionIndex,
} from "./mentions.js";
import { isCtrlKey } from "./keys.js";
import { onF2 } from "./functionKeys.js";
import { WORDMARK } from "./lobby.js";
import { latestMessageText, writeClipboardText } from "./clipboardCopy.js";
import { EXIT_CONFIRM_HINT } from "./exitConfirm.js";
import { useExitConfirm } from "./useExitConfirm.js";
import { activeQuestionAtBottom, moveQuestionFocus } from "./questionNav.js";
import { cursorCellStyle, useCursorBlink } from "./cursorBlink.js";
import { BotSwitcher } from "./BotSwitcher.js";
import {
  initialSwitcherSelection,
  moveSwitcherSelection,
  switcherEntries,
  switcherListRows,
  switcherWidth,
  switcherWindowStart,
} from "./botSwitcher.js";
import {
  attentionItems,
  attentionSegments,
  activeBots,
  botCycleDirection,
  visitedBots,
  cycleBot,
  switchableBots,
} from "./botSwitch.js";

/**
 * Prompt cursor cell. Owns the blink timer so each blink only re-renders this
 * cell, not the whole chat and transcript.
 */
function BlinkingCursorCell({
  active,
  text,
  caret,
  cell,
  background,
}: {
  active: boolean;
  text: string;
  caret: number;
  cell: string;
  background: string;
}) {
  const on = useCursorBlink(active, text, caret);
  const style = cursorCellStyle(active, on);
  if (style === "inverse") return <Text inverse>{cell}</Text>;
  if (style === "plain") return <Text backgroundColor={background}>{cell}</Text>;
  return (
    <Text dimColor backgroundColor={background}>
      {cell}
    </Text>
  );
}

/**
 * Animated spinner glyph for the working line. Owns its 100 ms timer so the
 * animation only re-renders this glyph, not the whole chat and transcript.
 */
function WorkingSpinner() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), WORKING_SPINNER_MS);
    return () => clearInterval(timer);
  }, []);
  return <Text color="yellow">{workingSpinnerFrame(tick)} </Text>;
}

import { insertPastedImagePath, readClipboardPaste } from "./clipboard.js";
import { answeringMemberNames, memberListLabel, sameRoster } from "./roster.js";
import {
  activityLineRows,
  capitalizeLabel,
  chatPresence,
  cornerStatus,
  cornerToneColor,
  rosterPollDelayMs,
  WORKING_SPINNER_MS,
  workingSpinnerFrame,
  type ChatPresence,
} from "./presence.js";
import {
  DEFAULT_POLL_MS,
  imageHydrateKey,
  mergeImagePathsFrom,
  mergePolledTranscript,
  transcriptNeedsImageHydrate,
} from "./poll.js";
import { pollRosterSnapshot, pollTranscriptSnapshot, shouldApplyPollTranscript } from "./chatPoll.js";

type Props = {
  client: HostClient;
  agent: Agent;
  roster?: Agent[];
  timeoutMs?: number;
  pollMs?: number;
  onRoster?: (agents: Agent[]) => void;
  /** Sidebar sections, so bot switching follows the lobby order. */
  sections?: SidebarSection[];
  onSwitch: () => void;
  /** Open another bot directly, as if it had been picked in the lobby. */
  onSelectBot?: (agent: Agent) => void;
};

type Status =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "sending" }
  | { kind: "error"; message: string };

type Draft = { text: string; caret: number };

const EMPTY_DRAFT: Draft = { text: "", caret: 0 };

/** Ink 7 has no TextInput that can share alt-screen + a mention overlay; own the caret. */


/** Ctrl+V, Alt+V, raw \x16 / ESC v, and CSI-u forms of those chords. */
function isClipboardPasteShortcut(input: string, key: { ctrl?: boolean; meta?: boolean }): boolean {
  if (isCtrlKey(input, key, "v") || input === "\x16") return true;
  if (input === "\x1bv" || input === "\x1bV") return true;
  if (key.meta && !key.ctrl && (input === "v" || input === "V")) return true;
  if (/(?:\x1b)?\[118;3(?::\d+)?u$/.test(input)) return true;
  return false;
}

/** Alt+<letter>: ESC letter, or kitty/meta flag with the bare letter. */
function isAltKey(input: string, key: { ctrl?: boolean; meta?: boolean }, letter: string): boolean {
  const lower = letter.toLowerCase();
  const upper = lower.toUpperCase();
  if (input === "\x1b" + lower || input === "\x1b" + upper) return true;
  if (key.meta && !key.ctrl && (input === lower || input === upper)) return true;
  const code = lower.charCodeAt(0);
  // CSI-u: ESC [ <code> ; 3 u (Alt = modifier bits 2, encoded +1 = 3).
  return new RegExp(`(?:\\x1b)?\\[${code};3(?::\\d+)?u$`).test(input);
}

const NOTICE_MS = 2000;

function printableChunk(input: string): string {
  let out = "";
  for (const ch of input) {
    if (ch === "\n" || ch >= " ") out += ch;
  }
  return out;
}

function termSize(columns: number, rows: number): { width: number; height: number } {
  return {
    width: Math.max(40, columns || 80),
    height: Math.max(12, rows || 24),
  };
}

function clippedPictureLabel(row: TranscriptRow, firstVisible: boolean): string {
  if (!firstVisible) return " ";
  const text = row.text.trim();
  if (text) return row.text;
  return imagePlaceholder(row.image ?? {});
}

type UserBlock = Pick<UserBlockTheme, "background" | "promptBackground" | "promptBorder" | "accent" | "foreground" | "sender" | "spanColors">;

/** Chevron that marks the first content row of each of your messages (same glyph the prompt used). */
export const USER_CHEVRON = "❯";

/**
 * User turns render as an OpenCode-style background block, 2 columns of padding
 * on each side, painted with the Omarchy theme color. The left padding holds a
 * `❯` chevron on the message's first content row, so your messages are easy to
 * spot; the text column is unchanged and wrapped lines stay aligned under it.
 * Bot turns stay plain on the terminal background.
 */
function withUserBlock(
  row: TranscriptRow,
  node: ReactNode,
  key: string,
  theme: UserBlock,
  chevron: boolean,
): ReactNode {
  if (row.role !== "user" || row.kind === "empty") return node;
  return (
    <Box key={key} flexDirection="row" width="100%" flexShrink={0} backgroundColor={theme.background}>
      <Box width={USER_BLOCK_PAD_LEFT} flexShrink={0}>
        {chevron ? (
          <Text color={theme.accent} backgroundColor={theme.background}>
            {(" " + USER_CHEVRON).padEnd(USER_BLOCK_PAD_LEFT)}
          </Text>
        ) : (
          <Text backgroundColor={theme.background}>{" ".repeat(USER_BLOCK_PAD_LEFT)}</Text>
        )}
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} overflowY="hidden">
        {node}
      </Box>
      <Box width={USER_BLOCK_PAD_X} flexShrink={0}>
        <Text backgroundColor={theme.background}>{" ".repeat(USER_BLOCK_PAD_X)}</Text>
      </Box>
    </Box>
  );
}


function renderTranscriptRows(rows: TranscriptRow[], inner: number, theme: UserBlock): ReactNode[] {
  const out: React.ReactNode[] = [];
  const owner: TranscriptRow[] = [];
  const chevrons: boolean[] = [];
  // First content row of each user block gets the chevron (not the blank pad rows).
  let userBlockOpen = false;
  let chevronPending = false;
  const push = (node: ReactNode, ownerRow: TranscriptRow) => {
    out.push(node);
    owner.push(ownerRow);
    const inBlock = ownerRow.role === "user" && ownerRow.kind !== "empty";
    if (!inBlock) {
      userBlockOpen = false;
      chevronPending = false;
      chevrons.push(false);
      return;
    }
    if (!userBlockOpen) {
      userBlockOpen = true;
      chevronPending = true;
    }
    const mark = chevronPending && ownerRow.kind !== "pad";
    if (mark) chevronPending = false;
    chevrons.push(mark);
  };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row) continue;
    const isUser = row.role === "user";
    const bg = isUser && row.kind !== "empty" ? theme.background : undefined;
    if (row.kind === "picture" && isFullPictureRun(rows, i)) {
      push(<Picture key={row.pictureId ?? `pic-${i}`} row={row} inner={isUser ? Math.max(1, inner - USER_BLOCK_PAD_LEFT - USER_BLOCK_PAD_X) : inner} backgroundColor={bg} />, row);
      i += IMAGE_CELL_ROWS - 1;
      continue;
    }
    if (row.kind === "picture") {
      const firstVisible = i === 0 || rows[i - 1]?.pictureId !== row.pictureId;
      push(
        <Text
          key={`p-${row.pictureId ?? i}-${i}`}
          dimColor={!(isUser && theme.foreground)}
          color={isUser && theme.foreground ? userSpanColor(theme, "yellow") : "yellow"}
          backgroundColor={bg}
          wrap="truncate"
        >
          {clippedPictureLabel(row, firstVisible)}
        </Text>,
        row,
      );
      continue;
    }
    if (row.kind === "empty") {
      push(<Text key={`e-${i}`}> </Text>, row);
      continue;
    }
    if (row.kind === "pad") {
      push(<Text key={`pad-${i}`} backgroundColor={bg}> </Text>, row);
      continue;
    }
    if (row.kind === "body" && row.spans && row.spans.length > 0) {
      push(
        <Text
          key={`md-${i}-${row.text.trimStart().slice(0, 16)}`}
          color={isUser ? (theme.foreground ?? "cyan") : "white"}
          backgroundColor={bg}
          wrap="truncate"
        >
          {row.spans.map((span, k) => (
            <Text
              key={k}
              bold={span.bold}
              italic={span.italic}
              strikethrough={span.strike}
              underline={span.underline}
              dimColor={isUser && theme.foreground ? false : span.dim}
              color={isUser ? userSpanColor(theme, span.color) : span.color}
              backgroundColor={bg}
            >
              {span.text}
            </Text>
          ))}
        </Text>,
        row,
      );
      continue;
    }
    if (row.kind === "card" && row.focused) {
      push(
        <Text key={`card-focus-${i}`} bold color={isUser && theme.sender ? theme.sender : theme.accent} backgroundColor={isUser ? bg : undefined} wrap="truncate">
          {row.text}
        </Text>,
        row,
      );
      continue;
    }
    const color = isUser
      ? row.kind === "speaker"
        ? (theme.sender ?? "cyan")
        : (theme.foreground ?? "cyan")
      : row.kind === "speaker"
        ? speakerColor(row.text)
        : row.kind === "image" || row.kind === "card"
          ? "yellow"
          : "white";
    push(
      <Text
        key={`${row.kind}-${i}-${row.text.trimStart().slice(0, 16)}`}
        bold={row.kind === "speaker"}
        dimColor={(row.kind === "image" || row.kind === "quote") && !(isUser && theme.foreground)}
        color={color}
        backgroundColor={bg}
        wrap="truncate"
      >
        {/* Blank rows (paragraph gaps) need a space: Ink gives an empty <Text> zero height. */}
        {row.text.length === 0 ? " " : row.text}
      </Text>,
      row,
    );
  }
  return out.map((node, k) => withUserBlock(owner[k]!, node, `block-${k}`, theme, chevrons[k] === true));
}

/** Unsent prompt per bot, so switching bots does not lose what you were typing. */
const draftsByAgent = new Map<string, Draft>();

/** Forget all saved drafts (tests). */
export function clearChatDrafts(): void {
  draftsByAgent.clear();
}

export function Chat({
  client,
  agent,
  roster = [],
  timeoutMs,
  pollMs = DEFAULT_POLL_MS,
  onRoster,
  sections = [],
  onSwitch,
  onSelectBot,
}: Props) {
  const { exit } = useApp();
  const exitConfirm = useExitConfirm(exit);
  const { stdout } = useStdout();
  const { columns, rows } = useWindowSize();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  // Unsent drafts survive switching bots (kept per bot for this TUI session).
  const [draft, setDraft] = useState<Draft>(() => draftsByAgent.get(agent.id) ?? EMPTY_DRAFT);
  useEffect(() => {
    if (draft.text.length > 0) draftsByAgent.set(agent.id, draft);
    else draftsByAgent.delete(agent.id);
  }, [agent.id, draft]);
  useEffect(() => {
    visitedBots.add(agent.id);
  }, [agent.id]);
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [scrollOffset, setScrollOffset] = useState(0);
  const [liveRoster, setLiveRoster] = useState(roster);
  const [presence, setPresence] = useState<ChatPresence>(() => chatPresence(agent, roster, []));
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [pollReady, setPollReady] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherQuery, setSwitcherQuery] = useState("");
  const [switcherIndex, setSwitcherIndex] = useState(0);
  const switcherOpenRef = useRef(false);
  switcherOpenRef.current = switcherOpen;
  const [questionFocus, setQuestionFocus] = useState<{ entryId: string; index: number } | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectModeRef = useRef(selectMode);
  selectModeRef.current = selectMode;
  const abortRef = useRef<AbortController | null>(null);
  const localTurnSeqRef = useRef(0);
  const pollDelayAbortRef = useRef<AbortController | null>(null);
  const rosterDelayAbortRef = useRef<AbortController | null>(null);
  const onRosterRef = useRef(onRoster);
  onRosterRef.current = onRoster;
  const onSelectBotRef = useRef(onSelectBot);
  onSelectBotRef.current = onSelectBot;
  const switcherQueryRef = useRef(switcherQuery);
  switcherQueryRef.current = switcherQuery;
  const switcherIndexRef = useRef(switcherIndex);
  switcherIndexRef.current = switcherIndex;
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const transcriptRevisionRef = useRef(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // Keep draftRef current synchronously across back-to-back useInput events in the
  // same stdin chunk (e.g. held Backspace split into multiple \x7f events by Ink).
  const setDraftSync = useCallback((next: Draft) => {
    if (next.text === draftRef.current.text && next.caret === draftRef.current.caret) return;
    draftRef.current = next;
    setDraft(next);
  }, []);
  const updateDraftSync = useCallback((fn: (prev: Draft) => Draft) => {
    const next = fn(draftRef.current);
    if (next.text === draftRef.current.text && next.caret === draftRef.current.caret) return;
    draftRef.current = next;
    setDraft(next);
  }, []);
  const statusRef = useRef(status);
  statusRef.current = status;
  const agentRef = useRef(agent);
  agentRef.current = agent;
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const liveRosterRef = useRef(liveRoster);
  liveRosterRef.current = liveRoster;
  const presenceRef = useRef(presence);
  presenceRef.current = presence;
  const agentId = agent.id;
  const liveAgent = liveRoster.find((row) => row.id === agentId) ?? agent;
  const displayName = liveAgent.name.trim() || "agent";
  const isGroup = liveAgent.isGroup === true;
  const labelCtx = useMemo(
    () => ({
      agentName: displayName,
      isGroup,
      members: liveAgent.members,
      roster: liveRoster,
    }),
    [displayName, isGroup, liveAgent.members, liveRoster],
  );
  const headerMembers = memberListLabel(liveAgent, liveRoster);
  const mentionOptions = useMemo(
    () => (isGroup ? mentionNames(liveAgent, liveRoster) : []),
    [isGroup, liveAgent, liveRoster],
  );
  const mentionQ = isGroup ? mentionQuery(draft.text, draft.caret) : null;
  const mentionMatches = mentionQ ? filterMentions(mentionOptions, mentionQ.prefix) : [];
  const mentionQueryKey = mentionQ ? `${mentionQ.start}:${mentionQ.prefix}` : "";
  const menuOpen = mentionMenuOpen(mentionMatches.length, mentionDismissed);
  const mentionShown = menuOpen ? visibleMentions(mentionMatches, mentionIndex) : [];

  const { width, height } = termSize(columns, rows);
  // No transcript border any more: only the horizontal padding is reserved.
  const inner = innerWidth(width, 1, 0);
  // Re-read (cached by mtime) each render so a theme switch applies without restarting.
  const userBlock = loadUserBlockTheme();
  // Prompt block shares the transcript column: 1 col margin + 2 cols inner pad (USER_BLOCK_PAD_X), each side,
  // so the input text starts in the same column as user message text.
  const composeWidth = Math.max(4, width - 2 - USER_BLOCK_PAD_X * 2);
  // Full borderless block: text width + 2 pad columns on each side.
  const promptBlockWidth = composeWidth + USER_BLOCK_PAD_X * 2;
  const composeLaid = layoutCompose(draft.text, draft.caret, composeWidth);
  const composeInner = composeInnerHeight(composeLaid.lines.length);
  const composeView = visibleComposeWindow(composeLaid.lines, composeLaid.line, composeInner);
  const activityRows = activityLineRows(presence);
  const transcriptH = Math.max(1, height - chromeRows(composeInner, activityRows));
  const padBottom = transcriptPadBottom(false);
  const lineBudget = Math.max(
    1,
    transcriptInnerHeight(height, composeInner, padBottom, activityRows) -
      (status.kind === "error" ? 1 : 0) -
      (menuOpen ? Math.min(mentionMatches.length, MAX_VISIBLE_MENTIONS) : 0),
  );
  // Detected once: foot/tmux without Kitty graphics gets a one-line image label, not a blank reserved block.
  const activeQuestion = useMemo(() => activeQuestionAtBottom(turns), [turns]);
  const draftEmpty = draft.text.length === 0;
  const questionNavActive =
    activeQuestion != null && draftEmpty && !menuOpen && status.kind !== "loading";
  const questionFocusIndex =
    activeQuestion && questionFocus?.entryId === activeQuestion.entryId
      ? Math.min(questionFocus.index, activeQuestion.optionCount - 1)
      : 0;
  const questionNavRef = useRef<{ entryId: string; optionCount: number; index: number } | null>(null);
  questionNavRef.current =
    questionNavActive && activeQuestion
      ? { entryId: activeQuestion.entryId, optionCount: activeQuestion.optionCount, index: questionFocusIndex }
      : null;
  const kittyGraphics = useMemo(() => supportsKittyGraphics(), []);
  // Keyed on scalar questionFocus fields (not draft.text) so typing/deleting in the
  // prompt never re-parses Markdown or re-wraps the transcript history.
  const activeQuestionId = draftEmpty && activeQuestion ? activeQuestion.entryId : null;
  const activeQuestionFocusIdx = activeQuestionId ? questionFocusIndex : -1;
  const allRows = useMemo(
    () => turnsToRows(turns, inner, labelCtx, {
      paintImages: kittyGraphics,
      questionFocus:
        activeQuestionId != null
          ? { entryId: activeQuestionId, index: activeQuestionFocusIdx }
          : null,
    }),
    [turns, inner, labelCtx, kittyGraphics, activeQuestionId, activeQuestionFocusIdx],
  );
  const rowCount = allRows.length;
  const prevRowCountRef = useRef(rowCount);

  const syncPresence = useCallback((focus: Agent, nextRoster: Agent[], nextTurns: ChatTurn[]) => {
    const next = chatPresence(focus, nextRoster, nextTurns);
    const prev = presenceRef.current;
    if (next.kind === prev.kind && (next.kind === "idle" || next.text === (prev as { text: string }).text)) return;
    presenceRef.current = next;
    setPresence(next);
  }, []);

  /**
   * Mark this chat read: locally (lobby watermark) right away, and on the host via
   * setAgentUnread so the desktop app badge clears too. Never throws into the chat.
   * Skips the host call when the same position was already acknowledged.
   */
  const readSyncRef = useRef<{ position: string; acked: boolean; inflight: boolean } | null>(null);
  const syncRead = useCallback(
    (row: Agent, shownTurns: ChatTurn[]) => {
      const key = client.rosterCacheKey ?? client.source;
      const tailEntryId = transcriptTailId(shownTurns);
      const position = [rosterMarker(row) ?? "", row.lastActivityAtMs ?? "", tailEntryId ?? "", row.unreadCount ?? 0].join("|");
      const state = readSyncRef.current;
      // Same position: done, in flight, or already tried and refused — do not hammer the host.
      if (state && state.position === position) return;
      const marks = loadReadMarks(key);
      const prev = marks[row.id];
      const alreadyAcked = state?.position === position ? state.acked : false;
      saveReadMarks(key, noteRead(marks, row, { ...(tailEntryId ? { tailEntryId } : {}), serverAck: alreadyAcked }));
      const canMark = typeof client.markAgentRead === "function";
      if (!canMark || alreadyAcked || (prev?.serverAck && state?.position === position)) {
        readSyncRef.current = { position, acked: alreadyAcked, inflight: false };
        return;
      }
      readSyncRef.current = { position, acked: false, inflight: true };
      client.markAgentRead!(row.id).then(
        () => {
          // Only flag the ack: a newer read may have moved the watermark meanwhile.
          const latest = loadReadMarks(key);
          const current = latest[row.id];
          if (current && !current.serverAck) saveReadMarks(key, { ...latest, [row.id]: { ...current, serverAck: true } });
          if (readSyncRef.current?.position === position) {
            readSyncRef.current = { position, acked: true, inflight: false };
          }
        },
        () => {
          // Host refused or is unreachable: the local watermark still clears the TUI lobby.
          if (readSyncRef.current?.position === position) {
            readSyncRef.current = { position, acked: false, inflight: false };
          }
        },
      );
    },
    [client],
  );

  const hydrateGenRef = useRef(0);
  const hydrateInflightRef = useRef(false);
  const hydrateKeyRef = useRef("");
  const scheduleImageHydrate = useCallback(
    (turnsToHydrate: ChatTurn[]) => {
      if (!transcriptNeedsImageHydrate(turnsToHydrate)) {
        hydrateKeyRef.current = "";
        return;
      }
      const key = imageHydrateKey(turnsToHydrate);
      if (hydrateInflightRef.current || key === hydrateKeyRef.current) return;
      hydrateKeyRef.current = key;
      hydrateInflightRef.current = true;
      const gen = ++hydrateGenRef.current;
      void client
        .hydrateTranscript(agentId, turnsToHydrate)
        .then((hydrated) => {
          if (gen !== hydrateGenRef.current) return;
          setTurns((current) => mergeImagePathsFrom(hydrated, current));
        })
        .finally(() => {
          hydrateInflightRef.current = false;
          if (gen === hydrateGenRef.current && !transcriptNeedsImageHydrate(turnsRef.current)) {
            hydrateKeyRef.current = "";
          }
        });
    },
    [agentId, client],
  );

  const load = useCallback(async () => {
    transcriptRevisionRef.current += 1;
    const revision = transcriptRevisionRef.current;
    setPollReady(false);
    setStatus({ kind: "loading" });
    setScrollOffset(0);
    try {
      const history = await client.getTranscript(agentId, undefined, { hydrate: false });
      if (revision !== transcriptRevisionRef.current) return;
      setTurns(history);
      setStatus({ kind: "idle" });
      setPollReady(true);
      syncRead(liveRosterRef.current.find((row) => row.id === agentId) ?? agentRef.current, history);
      scheduleImageHydrate(history);
    } catch (err) {
      if (revision !== transcriptRevisionRef.current) return;
      const message = err instanceof HostClientError ? err.message : errorMessage(err);
      setStatus({ kind: "error", message });
      setPollReady(true);
    }
  }, [agentId, client, scheduleImageHydrate, syncRead]);

  useEffect(() => {
    void load();
    return () => {
      abortRef.current?.abort();
    };
  }, [load]);

  // Select mode releases the mouse so the terminal's own click-drag selection works.
  useEffect(() => {
    stdout.write(selectMode ? DISABLE_MOUSE : ENABLE_MOUSE);
    return () => {
      stdout.write(DISABLE_MOUSE);
    };
  }, [stdout, selectMode]);

  const showNotice = useCallback((text: string) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setNotice(text);
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, NOTICE_MS);
  }, []);

  useEffect(
    () => () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    },
    [],
  );

  const toggleSelectMode = useCallback(() => {
    const next = !selectModeRef.current;
    selectModeRef.current = next;
    setSelectMode(next);
    showNotice(
      next
        ? "Select mode: drag with the mouse to select · F2 / Alt+S back to wheel scroll"
        : "Mouse wheel scroll on",
    );
  }, [showNotice]);

  useEffect(() => onF2(toggleSelectMode), [toggleSelectMode]);

  const copyText = useCallback(
    (text: string | undefined, label: string) => {
      if (!text) {
        showNotice(`Nothing to copy (${label})`);
        return;
      }
      void writeClipboardText(text, { writeOsc52: (seq) => stdout.write(seq) }).then(
        (writer) => showNotice(writer ? `Copied ${label} to clipboard` : "Copy failed: no clipboard tool"),
        () => showNotice("Copy failed"),
      );
    },
    [showNotice, stdout],
  );

  useEffect(() => {
    setScrollOffset((offset) =>
      adjustScrollOffset({
        offset,
        prevRowCount: prevRowCountRef.current,
        nextRowCount: rowCount,
        budget: lineBudget,
      }),
    );
    prevRowCountRef.current = rowCount;
  }, [rowCount, lineBudget]);

  useEffect(() => {
    setLiveRoster(roster);
    syncPresence(agent, roster, turnsRef.current);
  }, [agent, roster, syncPresence]);

  useEffect(() => {
    syncPresence(liveAgent, liveRoster, turns);
  }, [liveAgent, liveRoster, syncPresence, turns]);

  // While this chat is open, anything that arrives is being read: keep it marked read.
  useEffect(() => {
    if (!pollReady || status.kind === "loading" || status.kind === "error") return;
    syncRead(liveRoster.find((row) => row.id === agentId) ?? agent, turns);
  }, [agent, agentId, liveRoster, pollReady, status.kind, syncRead, turns]);

  useEffect(() => {
    setMentionDismissed(false);
    setMentionIndex(0);
  }, [mentionQueryKey]);

  useEffect(() => {
    if (!pollReady) return;
    let cancelled = false;
    let unchangedTicks = 0;
    const loop = async (): Promise<void> => {
      while (!cancelled) {
        const statusAtStart = statusRef.current.kind;
        const transcriptRevisionAtStart = transcriptRevisionRef.current;
        const snapshot = await pollTranscriptSnapshot({
          client,
          agentId,
          statusKind: statusAtStart,
        });
        if (cancelled) return;
        let appliedChange = false;
        let paceTurns = turnsRef.current;
        if (
          shouldApplyPollTranscript({
            snapshot,
            statusAtStart,
            statusNow: statusRef.current.kind,
            transcriptRevisionAtStart,
            transcriptRevisionNow: transcriptRevisionRef.current,
          })
        ) {
          const before = turnsRef.current;
          const merged = mergePolledTranscript(before, snapshot.history!);
          appliedChange = merged !== before;
          if (appliedChange) {
            // Keep the loop's view of turns current for pacing; render will sync the ref.
            turnsRef.current = merged;
            paceTurns = merged;
            setTurns((prev) => {
              if (prev === before) return merged;
              const remixed = mergePolledTranscript(prev, snapshot.history!);
              turnsRef.current = remixed;
              paceTurns = remixed;
              return remixed;
            });
            scheduleImageHydrate(paceTurns);
          }
        }
        const answering =
          answeringMemberNames(agentRef.current, liveRosterRef.current, paceTurns).length > 0;
        const busy =
          isTranscriptPollBusy(statusRef.current.kind, answering) || presenceRef.current.kind !== "idle";
        unchangedTicks = nextUnchangedPollTicks({
          unchangedTicks,
          transcriptFetched: snapshot.transcriptFetched,
          appliedChange,
          busy,
        });
        const waitMs = transcriptPollDelayMs({
          idleMs: pollMs,
          busy,
          unchangedTicks,
        });
        const delayAbort = new AbortController();
        pollDelayAbortRef.current = delayAbort;
        try {
          await delay(waitMs, { signal: delayAbort.signal });
        } catch {
          if (cancelled) return;
          // Woken early (send / status change) — continue the loop.
        } finally {
          if (pollDelayAbortRef.current === delayAbort) pollDelayAbortRef.current = null;
        }
      }
    };
    void loop();
    return () => {
      cancelled = true;
      pollDelayAbortRef.current?.abort();
    };
  }, [agentId, client, pollMs, pollReady, scheduleImageHydrate]);

  useEffect(() => {
    if (!pollReady) return;
    let cancelled = false;
    const applyRoster = (nextRoster: Agent[]) => {
      // An unchanged roster must not re-render the chat (or the parent) every poll.
      if (sameRoster(liveRosterRef.current, nextRoster)) return;
      liveRosterRef.current = nextRoster;
      setLiveRoster(nextRoster);
      syncPresence(agentRef.current, nextRoster, turnsRef.current);
      onRosterRef.current?.(nextRoster);
    };
    const loop = async (): Promise<void> => {
      while (!cancelled) {
        const rosterSnap = await pollRosterSnapshot({ client });
        if (cancelled) return;
        if (rosterSnap.rosterFetched && rosterSnap.roster) {
          applyRoster(rosterSnap.roster);
        }
        const delayAbort = new AbortController();
        rosterDelayAbortRef.current = delayAbort;
        const rosterWaitMs = rosterPollDelayMs(
          liveRosterRef.current,
          presenceRef.current.kind !== "idle" || statusRef.current.kind !== "idle",
        );
        try {
          await delay(rosterWaitMs, undefined, { signal: delayAbort.signal });
        } catch {
          return;
        } finally {
          if (rosterDelayAbortRef.current === delayAbort) rosterDelayAbortRef.current = null;
        }
      }
    };
    void loop();
    return () => {
      cancelled = true;
      rosterDelayAbortRef.current?.abort();
    };
    // onRoster is read through onRosterRef: a new callback identity must not restart the loop.
  }, [client, pollReady, syncPresence]);

  const runCommand = useCallback(
    async (command: ChatCommand) => {
      if (command.type === "copy") {
        setDraftSync(EMPTY_DRAFT);
        const text = latestMessageText(turnsRef.current, command.which);
        copyText(text, command.which === "user" ? "latest message from you" : "latest reply");
        return;
      }
      if (command.type === "select") {
        setDraftSync(EMPTY_DRAFT);
        toggleSelectMode();
        return;
      }
      if (command.type === "bots") {
        setDraftSync(EMPTY_DRAFT);
        openSwitcherRef.current();
        return;
      }
      if (command.type === "stop") {
        setDraftSync(EMPTY_DRAFT);
        void client.interrupt(agentId).catch(() => undefined);
        showNotice("Stop requested");
        return;
      }
      if (command.type === "invalid") {
        setStatus({ kind: "error", message: command.message });
        return;
      }
      transcriptRevisionRef.current += 1;
      setDraftSync(EMPTY_DRAFT);
      setScrollOffset(0);
      setStatus({ kind: "sending" });
      try {
        if (command.type === "answer") {
          await client.answerQuestion(agentId, command.entryId, command.value);
        } else {
          await client.react(agentId, command.entryId, command.emoji);
        }
        setStatus({ kind: "idle" });
      } catch (err) {
        const message = err instanceof HostClientError ? err.message : errorMessage(err);
        setStatus({ kind: "error", message });
      }
      pollDelayAbortRef.current?.abort();
    },
    [agentId, client, copyText, showNotice, toggleSelectMode],
  );

  const send = useCallback(
    async (text: string) => {
      const prompt = text.trim();
      if (!prompt || statusRef.current.kind === "loading") return;

      const command = parseChatCommand(prompt, turnsRef.current);
      if (command) {
        await runCommand(command);
        return;
      }

      transcriptRevisionRef.current += 1;
      const optimistic: ChatTurn = {
        id: `local-${Date.now()}-${++localTurnSeqRef.current}`,
        role: "user",
        speaker: "you",
        text: prompt,
        timestampMs: Date.now(),
      };
      setTurns((current) => [...current, optimistic]);
      turnsRef.current = [...turnsRef.current, optimistic];
      setDraftSync(EMPTY_DRAFT);
      setScrollOffset(0);
      setStatus({ kind: "idle" });
      syncPresence(agentRef.current, liveRosterRef.current, turnsRef.current);
      pollDelayAbortRef.current?.abort();

      try {
        // Fire-and-forget in 1:1 and rooms alike: the prompt stays editable and
        // further messages can be sent while the bot answers. Polling merges the reply.
        await client.sendPrompt({
          agentId,
          prompt,
          wait: false,
          timeoutMs,
        });
      } catch (err) {
        const message = err instanceof HostClientError ? err.message : errorMessage(err);
        setStatus({ kind: "error", message });
      }
    },
    [agent.name, agentId, client, isGroup, liveRoster, runCommand, syncPresence, timeoutMs],
  );

  const page = Math.max(1, Math.floor(lineBudget / 2));

  const exitConfirmRef = useRef(exitConfirm);
  exitConfirmRef.current = exitConfirm;

  const openSwitcher = () => {
    const entries = switcherEntries(liveRosterRef.current, sectionsRef.current, "");
    setSwitcherQuery("");
    setSwitcherIndex(initialSwitcherSelection(entries, agentRef.current.id));
    switcherOpenRef.current = true;
    setSwitcherOpen(true);
  };
  const closeSwitcher = () => {
    switcherOpenRef.current = false;
    setSwitcherOpen(false);
  };
  const openSwitcherRef = useRef(openSwitcher);
  openSwitcherRef.current = openSwitcher;

  useInput((input, key) => {
    const switcherToggle = isCtrlKey(input, key, "o");
    if (switcherOpenRef.current) {
      // The popup owns the keyboard: nothing reaches the prompt or the transcript scroll.
      if (isCtrlKey(input, key, "c") || key.escape || switcherToggle) {
        closeSwitcher();
        return;
      }
      const entries = switcherEntries(liveRosterRef.current, sectionsRef.current, switcherQueryRef.current);
      if (key.upArrow || isCtrlKey(input, key, "p")) {
        setSwitcherIndex((index) => moveSwitcherSelection(Math.min(index, entries.length - 1), entries.length, -1));
        return;
      }
      if (key.downArrow || isCtrlKey(input, key, "n")) {
        setSwitcherIndex((index) => moveSwitcherSelection(Math.min(index, entries.length - 1), entries.length, 1));
        return;
      }
      if (key.return && !key.shift) {
        const pick = entries[Math.min(switcherIndexRef.current, entries.length - 1)];
        closeSwitcher();
        if (pick && pick.agent.id !== agentRef.current.id) onSelectBotRef.current?.(pick.agent);
        return;
      }
      if (key.backspace || key.delete || input === "\x7f" || input === "\b") {
        setSwitcherQuery((q) => [...q].slice(0, -1).join(""));
        setSwitcherIndex(0);
        return;
      }
      if (key.ctrl || key.meta || key.super) return;
      if (consumeMouseInput(input).events.length > 0) return;
      const typed = printableChunk(input).replace(/\n/g, "");
      if (typed) {
        setSwitcherQuery((q) => q + typed);
        setSwitcherIndex(0);
      }
      return;
    }
    if (switcherToggle) {
      openSwitcher();
      return;
    }
    if (isCtrlKey(input, key, "c")) {
      if (draftRef.current.text.length > 0) {
        // First Ctrl+C with text clears the prompt instead of quitting.
        setDraftSync(EMPTY_DRAFT);
        exitConfirmRef.current.disarm();
        return;
      }
      exitConfirmRef.current.arm();
      return;
    }
    exitConfirmRef.current.disarm();
    const current = statusRef.current;
    const { events } = consumeMouseInput(input);
    if (events.length > 0) {
      for (const event of events) {
        if (event.release) continue;
        const delta = scrollDeltaForButton(event.button);
        if (delta == null) continue;
        setScrollOffset((offset) => applyScrollDelta(offset, delta, rowCount, lineBudget));
      }
      return;
    }
    if (menuOpen) {
      if (key.escape) {
        setMentionDismissed(true);
        return;
      }
      if (key.upArrow) {
        setMentionIndex((index) => wrapMentionIndex(index, mentionMatches.length, -1));
        return;
      }
      if (key.downArrow) {
        setMentionIndex((index) => wrapMentionIndex(index, mentionMatches.length, 1));
        return;
      }
      if (key.tab || (key.return && !key.shift)) {
        const pick =
          mentionMatches.length === 1 ? mentionMatches[0] : mentionMatches[mentionIndex] ?? mentionMatches[0];
        if (pick) updateDraftSync((value) => completeMention(value.text, pick, value.caret));
        return;
      }
    }
    if (key.tab) return;
    if (key.escape) {
      // Esc always goes back to the lobby, even while the bot is working or needs you.
      // Stop a run explicitly with /stop.
      onSwitch();
      return;
    }
    if (isAltKey(input, key, "s")) {
      toggleSelectMode();
      return;
    }
    {
      const direction = botCycleDirection(input, key);
      if (direction != null) {
        const list = activeBots(switchableBots(liveRosterRef.current, sectionsRef.current), agentRef.current.id);
        const target = cycleBot(list, agentRef.current.id, direction);
        if (target) onSelectBotRef.current?.(target);
        return;
      }
    }
    if (isAltKey(input, key, "c")) {
      const draftText = draftRef.current.text;
      if (draftText.length > 0) copyText(draftText, "prompt");
      else copyText(latestMessageText(turnsRef.current, "assistant"), "latest reply");
      return;
    }
    {
      const nav = questionNavRef.current;
      if (nav && draftRef.current.text.length === 0) {
        if ((key.upArrow || key.downArrow) && !key.ctrl && !key.meta) {
          const index = moveQuestionFocus(nav.index, nav.optionCount, key.upArrow ? -1 : 1);
          setQuestionFocus({ entryId: nav.entryId, index });
          return;
        }
        if (key.return && !key.shift && !key.meta) {
          const command = parseChatCommand(`/answer ${nav.index + 1}`, turnsRef.current);
          if (command) void runCommand(command);
          return;
        }
      }
    }
    if (isCtrlKey(input, key, "b")) {
      if (current.kind === "sending") abortRef.current?.abort();
      onSwitch();
      return;
    }
    if (key.pageUp || isCtrlKey(input, key, "u")) {
      setScrollOffset((offset) => applyScrollDelta(offset, page, rowCount, lineBudget));
      return;
    }
    if (key.pageDown || isCtrlKey(input, key, "d")) {
      setScrollOffset((offset) => applyScrollDelta(offset, -page, rowCount, lineBudget));
      return;
    }
    // Home/End edit the prompt when there is a draft; on an empty draft they scroll history.
    if ((key.home || key.end) && draftRef.current.text.length === 0) {
      if (key.home) {
        setScrollOffset((offset) => applyScrollDelta(offset, Number.MAX_SAFE_INTEGER, rowCount, lineBudget));
      } else {
        setScrollOffset(0);
      }
      return;
    }
    if (isClipboardPasteShortcut(input, key)) {
      if (current.kind === "loading") return;
      void readClipboardPaste()
        .then((clip) => {
          if (clip.kind === "image") {
            updateDraftSync((value) => insertPastedImagePath(value.text, value.caret, clip.path));
          } else if (clip.kind === "text") {
            updateDraftSync((value) => insertAt(value.text, value.caret, clip.text));
          }
        })
        .catch(() => undefined);
      return;
    }
    // Up/Down move the prompt caret; the transcript scrolls with PgUp/PgDn, the wheel, Ctrl+u/d.
    const cmd = handleComposeKey(key, draftRef.current, composeWidth, input);
    if (cmd.type === "set") {
      const busyEdit = current.kind === "loading";
      if (busyEdit && cmd.draft.text !== draftRef.current.text) return;
      setDraftSync(cmd.draft);
      return;
    }
    if (cmd.type === "send") {
      if (current.kind === "loading") return;
      void send(draftRef.current.text);
      return;
    }
    if (isCtrlKey(input, key, "a")) {
      updateDraftSync((value) => ({ text: value.text, caret: 0 }));
      return;
    }
    if (isCtrlKey(input, key, "e")) {
      updateDraftSync((value) => ({ text: value.text, caret: value.text.length }));
      return;
    }
    if (current.kind === "loading") {
      return;
    }
    if (key.ctrl || key.meta || key.super) return;
    const chunk = printableChunk(input);
    if (chunk) updateDraftSync((value) => insertAt(value.text, value.caret, chunk));
  });

  // Transcript heuristics expire by age (60s), so re-check presence on a slow tick too.
  useEffect(() => {
    const timer = setInterval(() => {
      syncPresence(agentRef.current, liveRosterRef.current, turnsRef.current);
    }, 5_000);
    return () => clearInterval(timer);
  }, [syncPresence]);

  const view = useMemo(
    () => visibleTranscript(allRows, lineBudget, scrollOffset),
    [allRows, lineBudget, scrollOffset],
  );
  const transcriptNodes = useMemo(
    () => renderTranscriptRows(view.rows, inner, userBlock),
    [view.rows, inner, userBlock],
  );
  const readStateKey = client.rosterCacheKey ?? client.source;
  const attentionList = useMemo(
    () =>
      attentionSegments(
        attentionItems(applyReadMarks(liveRoster, loadReadMarks(readStateKey)), sections, agentId),
        Math.max(1, width - 2),
      ),
    [liveRoster, readStateKey, sections, agentId, width, turns],
  );
  const canType = status.kind !== "sending" && status.kind !== "loading";
  const busy = status.kind === "sending";
  const composePlaceholder = draft.text.length === 0 ? (busy ? "Waiting…" : "Type a message…") : null;
  const switcherShown = switcherOpen
    ? (() => {
        const entries = switcherEntries(
          applyReadMarks(liveRoster, loadReadMarks(client.rosterCacheKey ?? client.source)),
          sections,
          switcherQuery,
        );
        const selected = Math.max(0, Math.min(switcherIndex, entries.length - 1));
        const listRows = switcherListRows(Math.max(4, transcriptH - padBottom), entries.length);
        const windowStart = switcherWindowStart(entries.length, selected, listRows);
        const boxWidth = switcherWidth(width);
        const boxHeight = listRows + 3;
        return {
          entries,
          selected,
          listRows,
          windowStart,
          boxWidth,
          top: Math.max(0, Math.floor((transcriptH - padBottom - boxHeight) / 2)),
          left: Math.max(0, Math.floor((width - boxWidth) / 2)),
        };
      })()
    : null;
  const corner = cornerStatus(status.kind, presence, isGroup);
  const cornerColor = cornerToneColor(corner.tone, userBlock.accent);

  return (
    <Box flexDirection="column" width={width} height={height} overflowY="hidden">
      <Box flexDirection="column" height={HEADER_ROWS} paddingX={1} overflowY="hidden" flexShrink={0}>
        {/* GROK wordmark on the left; status top-right, bot name bottom-right. */}
        <Box justifyContent="space-between" height={1} overflowY="hidden">
          <Text bold wrap="truncate">
            {WORDMARK[0]}
          </Text>
          <Text>
            <Text color={cornerColor} dimColor={corner.tone === "dim"} bold={corner.tone === "warning" || corner.tone === "danger"}>
              ●
            </Text>
            <Text
              color={cornerColor}
              dimColor={corner.tone === "dim"}
              bold={corner.tone === "warning" || corner.tone === "danger"}
            >
              {" "}
              {corner.label}
            </Text>
          </Text>
        </Box>
        <Box justifyContent="space-between" height={1} overflowY="hidden">
          <Text bold wrap="truncate">
            {WORDMARK[1]}
          </Text>
          <Text wrap="truncate">
            {headerMembers ? (
              <Text dimColor>
                {headerMembers}
                {"  "}
              </Text>
            ) : null}
            <Text bold color={userBlock.accent}>
              {displayName}
            </Text>
          </Text>
        </Box>
        <Text dimColor wrap="truncate">
          {"─".repeat(Math.max(1, width - 2))}
        </Text>
      </Box>

      <Box
        flexDirection="column"
        justifyContent={TRANSCRIPT_JUSTIFY}
        paddingX={1}
        paddingBottom={padBottom}
        height={transcriptH}
        flexGrow={1}
        flexShrink={1}
        overflowY="hidden"
      >
        <Box flexDirection="column" flexShrink={0}>
          {status.kind === "error" ? <Text color="red">{status.message}</Text> : null}
          {view.rows.length === 0 && status.kind !== "error" ? (
            <Text dimColor>
              {status.kind === "loading" ? "Loading…" : "No messages yet. Type below and press Enter."}
            </Text>
          ) : (
            <>
              {view.clipped ? <Text dimColor>···</Text> : null}
              {transcriptNodes}
              {view.moreBelow ? <Text dimColor>···</Text> : null}
            </>
          )}
          {menuOpen && !switcherOpen
            ? mentionShown.map((name) => {
                const selected = name === mentionMatches[mentionIndex];
                return (
                  <Text key={name} inverse={selected} color={selected ? undefined : "yellow"} wrap="truncate">
                    {selected ? "› @" : "  @"}
                    {name}
                  </Text>
                );
              })
            : null}
        </Box>
      </Box>

      {switcherShown ? (
        <Box position="absolute" top={HEADER_ROWS + switcherShown.top} left={switcherShown.left}>
          <BotSwitcher
            entries={switcherShown.entries}
            allAgents={liveRoster}
            query={switcherQuery}
            selected={switcherShown.selected}
            windowStart={switcherShown.windowStart}
            listRows={switcherShown.listRows}
            width={switcherShown.boxWidth}
            currentId={agentId}
            theme={{ background: userBlock.background, panel: userBlock.promptBackground, accent: userBlock.accent }}
          />
        </Box>
      ) : null}

      {presence.kind !== "idle" ? (
        <Box height={1} marginX={1} marginTop={1} marginBottom={1} overflowY="hidden" flexShrink={0}>
          <Text wrap="truncate">
            {presence.kind === "needs-you" ? (
              <Text color="red" bold>
                ● {capitalizeLabel(presence.text)}
              </Text>
            ) : (
              <>
                <WorkingSpinner />
                <Text color="yellow">{capitalizeLabel(presence.text)}</Text>
              </>
            )}
          </Text>
        </Box>
      ) : null}

      <Box
        flexDirection="column"
        marginX={1}
        width={promptBlockWidth}
        paddingY={0}
        backgroundColor={userBlock.promptBackground}
        height={composeInner + 2 * COMPOSE_PAD_Y}
        overflowY="hidden"
        flexShrink={0}
      >
        {/* Borderless block: 1 full padding row above the text, painted edge to edge. */}
        <Text wrap="truncate" backgroundColor={userBlock.promptBackground}>
          {" ".repeat(promptBlockWidth)}
        </Text>
        {composeView.lines.map((line, i) => {
          const onCaret = i === composeView.line;
          const bg = userBlock.promptBackground;
          const pad = " ".repeat(USER_BLOCK_PAD_X);
          if (!onCaret) {
            const shown = composeDisplayLine(line);
            return (
              <Text key={`c-${i}`} wrap="truncate" color={userBlock.promptForeground} backgroundColor={bg}>
                <Text backgroundColor={bg}>{pad}</Text>
                <Text backgroundColor={bg}>{shown}</Text>
                <Text backgroundColor={bg}>{" ".repeat(Math.max(0, composeWidth - shown.length))}</Text>
                <Text backgroundColor={bg}>{pad}</Text>
              </Text>
            );
          }
          const cell = splitLineAtCaret(line, composeLaid.col);
          const placeholder = composePlaceholder ?? "";
          // 1 space between the cursor cell and the placeholder so they do not touch.
          const placeholderGap = placeholder ? 1 : 0;
          const used =
            cell.before.length + cell.cell.length + cell.after.length + placeholder.length + placeholderGap;
          return (
            <Text key={`c-${i}`} wrap="truncate" color={userBlock.promptForeground} backgroundColor={bg}>
              <Text backgroundColor={bg}>{pad}</Text>
              <Text backgroundColor={bg}>{cell.before}</Text>
              <BlinkingCursorCell active={canType} text={draft.text} caret={draft.caret} cell={cell.cell} background={bg} />
              <Text backgroundColor={bg}>{cell.after}</Text>
              {placeholder ? (
                <Text dimColor backgroundColor={bg}>
                  {" " + placeholder}
                </Text>
              ) : null}
              {used < composeWidth ? <Text backgroundColor={bg}>{" ".repeat(composeWidth - used)}</Text> : null}
              <Text backgroundColor={bg}>{pad}</Text>
            </Text>
          );
        })}
        {/* 1 full padding row below the text, painted edge to edge. */}
        <Text wrap="truncate" backgroundColor={userBlock.promptBackground}>
          {" ".repeat(promptBlockWidth)}
        </Text>
      </Box>

      <Box height={1} marginTop={1} overflowY="hidden" paddingX={1}>
        {exitConfirm.armed ? (
          <Text color="red" bold wrap="truncate">
            {EXIT_CONFIRM_HINT}
          </Text>
        ) : notice ? (
          <Text color={userBlock.accent} wrap="truncate">{notice}</Text>
        ) : selectMode ? (
          <Text dimColor wrap="truncate">
            <Text color="yellow">select mode</Text>
            {" · drag to select · F2 / Alt+S back · " + FOOTER_HINT}
          </Text>
        ) : (
          <Text dimColor wrap="truncate">
            {FOOTER_HINT}
          </Text>
        )}
      </Box>

      {/* Always one row, so the layout does not jump when another bot needs you. */}
      <Box height={1} overflowY="hidden" paddingX={1}>
        <Text wrap="truncate">
          {attentionList.map((segment, i) => (
            <Text
              key={i}
              color={segment.tone === "needs" ? "yellow" : segment.tone === "unread" ? "magenta" : undefined}
              dimColor={segment.tone === "dim"}
            >
              {segment.text}
            </Text>
          ))}
        </Text>
      </Box>
    </Box>
  );
}
