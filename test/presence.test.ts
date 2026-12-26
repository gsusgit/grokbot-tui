import assert from "node:assert/strict";
import { test } from "node:test";
import type { Agent, ChatTurn } from "../src/client/types.js";
import { asAgentRow } from "../src/client/transcript.js";
import { chromeRows, transcriptInnerHeight, TRANSCRIPT_PAD_BOTTOM } from "../src/tui/layout.js";
import {
  activityLineRows,
  activityText,
  chatPresence,
  cornerStatus,
  cornerToneColor,
  pendingCardSummary,
  workingSpinnerFrame,
  ACTIVITY_LINE_ROWS,
  WORKING_SPINNER_FRAMES,
} from "../src/tui/presence.js";

const traktor: Agent = { id: "traktor", name: "Traktor", isGroup: false };
const now = 1_000_000;

function turn(partial: Partial<ChatTurn> & Pick<ChatTurn, "role">): ChatTurn {
  return { id: Math.random().toString(36), speaker: partial.role, text: "", timestampMs: now - 1000, ...partial };
}

test("listAgents rows keep currentActivity, isRunningTurn and awaitingUserResponse.reason", () => {
  const row = asAgentRow({
    id: "traktor",
    name: "Traktor",
    isRunning: true,
    isRunningTurn: true,
    isComposingMessage: false,
    awaitingUserResponse: null,
    currentActivity: { kind: "tool", tool: "SetStatus", detail: "mejorando el auto-tagger" },
  });
  assert.equal(row?.isRunning, true);
  assert.equal(row?.isRunningTurn, true);
  assert.deepEqual(row?.currentActivity, { kind: "tool", tool: "SetStatus", detail: "mejorando el auto-tagger" });
  assert.equal(row?.awaitingUser, undefined);

  const waiting = asAgentRow({
    id: "a",
    name: "A",
    awaitingUserResponse: { tabId: "t", reason: "Approval needed: push to GitHub", since: 1 },
  });
  assert.equal(waiting?.awaitingUser, true);
  assert.equal(waiting?.awaitingReason, "Approval needed: push to GitHub");

  const dirty = asAgentRow({ id: "b", name: "B", currentActivity: { kind: "tool", tool: "SetStatus", detail: "a\u001b[31mb\n c" } });
  assert.ok(!/[\u001b\n]/.test(dirty?.currentActivity?.detail ?? ""));
  assert.equal(asAgentRow({ id: "c", name: "C", currentActivity: "nope" })?.currentActivity, undefined);
});

test("activityText follows the desktop: SetStatus detail, thinking, otherwise nothing", () => {
  assert.equal(activityText({ kind: "tool", tool: "SetStatus", detail: "mejorando el auto-tagger" }), "mejorando el auto-tagger");
  assert.equal(activityText({ kind: "tool", tool: "SetStatus", detail: "is checking the mix" }), "checking the mix");
  assert.equal(activityText({ kind: "thinking" }), "Thinking…");
  assert.equal(activityText({ kind: "tool", tool: "Shell", detail: "rm -rf" }), undefined);
  assert.equal(activityText(undefined), undefined);
});

test("a bot already working in the background shows its live activity when the chat opens", () => {
  const live: Agent = {
    ...traktor,
    isRunning: true,
    isRunningTurn: true,
    currentActivity: { kind: "tool", tool: "SetStatus", detail: "mejorando el auto-tagger" },
  };
  // Old transcript, nothing pending: only the roster says it is working.
  const turns = [turn({ role: "assistant", text: "done", timestampMs: now - 3_600_000 })];
  assert.deepEqual(chatPresence(traktor, [live], turns, now), { kind: "working", text: "mejorando el auto-tagger" });
});

test("working without a status phrase falls back to Working…", () => {
  assert.deepEqual(chatPresence(traktor, [{ ...traktor, isRunning: true }], [], now), {
    kind: "working",
    text: "Working…",
  });
  assert.deepEqual(
    chatPresence(traktor, [{ ...traktor, isRunningTurn: true, currentActivity: { kind: "tool", tool: "Shell" } }], [], now),
    { kind: "working", text: "Working…" },
  );
  assert.deepEqual(chatPresence(traktor, [{ ...traktor, currentActivity: { kind: "thinking" } }], [], now), {
    kind: "working",
    text: "Thinking…",
  });
});

test("idle bot is idle, and a finished run clears the working state", () => {
  assert.deepEqual(chatPresence(traktor, [{ ...traktor, isRunning: false, isRunningTurn: false }], [], now), { kind: "idle" });
  assert.deepEqual(chatPresence(traktor, [], [], now), { kind: "idle" });
});

test("right after sending, the transcript tail marks the bot as working before the roster catches up", () => {
  const turns = [turn({ role: "assistant", text: "hi" }), turn({ role: "user", speaker: "you", text: "go", timestampMs: now - 500 })];
  assert.deepEqual(chatPresence(traktor, [{ ...traktor, isRunning: false }], turns, now), {
    kind: "working",
    text: "Working…",
  });
});

test("needs you from host awaitingUserResponse, with its reason", () => {
  const live: Agent = { ...traktor, awaitingUser: true, awaitingReason: "Approval needed: push to GitHub" };
  assert.deepEqual(chatPresence(traktor, [live], [], now), {
    kind: "needs-you",
    text: "Needs you · Approval needed: push to GitHub",
  });
  assert.deepEqual(chatPresence(traktor, [{ ...traktor, awaitingUser: true }], [], now), {
    kind: "needs-you",
    text: "Needs you",
  });
});

test("needs you takes priority over working", () => {
  const live: Agent = {
    ...traktor,
    isRunning: true,
    awaitingUser: true,
    currentActivity: { kind: "tool", tool: "SetStatus", detail: "esperando" },
  };
  assert.equal(chatPresence(traktor, [live], [], now).kind, "needs-you");
});

test("an open question or pending approval card after the user's last message means needs you", () => {
  const question: ChatTurn = turn({
    role: "assistant",
    card: { kind: "question", prompt: "¿Publico el repo?", options: [], state: "open" },
  });
  const turns = [turn({ role: "user", speaker: "you", text: "sube el repo" }), question];
  assert.equal(pendingCardSummary(turns), "Question: ¿Publico el repo?");
  assert.deepEqual(chatPresence(traktor, [traktor], turns, now), {
    kind: "needs-you",
    text: "Needs you · Question: ¿Publico el repo?",
  });

  const approval: ChatTurn = turn({
    role: "assistant",
    card: { kind: "approval", status: "pending", summary: "git push", command: "", reason: "" },
  });
  assert.equal(pendingCardSummary([approval]), "Approval needed: git push");

  const answered: ChatTurn = turn({
    role: "assistant",
    card: { kind: "question", prompt: "x", options: [], state: "answered", answer: "y" },
  });
  assert.equal(pendingCardSummary([answered]), null);
  const approved: ChatTurn = turn({
    role: "assistant",
    card: { kind: "approval", status: "approved", summary: "git push", command: "", reason: "" },
  });
  assert.equal(pendingCardSummary([approved]), null);
  // The user moved on after the card: no longer waiting.
  assert.equal(pendingCardSummary([question, turn({ role: "user", speaker: "you", text: "luego" })]), null);
});

test("rooms name the busy member and its activity", () => {
  const room: Agent = { id: "room", name: "Room", isGroup: true, memberIds: ["a", "b"] };
  const a: Agent = {
    id: "a",
    name: "Ada",
    isGroup: false,
    isRunning: true,
    currentActivity: { kind: "tool", tool: "SetStatus", detail: "revisando tests" },
  };
  const b: Agent = { id: "b", name: "Bea", isGroup: false };
  assert.deepEqual(chatPresence(room, [room, a, b], [], now), { kind: "working", text: "Ada: revisando tests" });
  assert.deepEqual(chatPresence(room, [room, { ...a, currentActivity: undefined }, { ...b, isRunning: true }], [], now), {
    kind: "working",
    text: "Ada, Bea: Working…",
  });
  assert.deepEqual(chatPresence(room, [room, { ...b, awaitingUser: true, awaitingReason: "Pick one" }, a], [], now), {
    kind: "needs-you",
    text: "Needs you · Bea: Pick one",
  });
});

test("corner status: needs you (danger) > working (warning) > idle", () => {
  assert.deepEqual(cornerStatus("idle", { kind: "idle" }), { label: "idle", tone: "dim" });
  assert.deepEqual(cornerStatus("idle", { kind: "working", text: "Working…" }), { label: "working", tone: "warning" });
  assert.deepEqual(cornerStatus("idle", { kind: "needs-you", text: "Needs you" }), { label: "needs you", tone: "danger" });
  assert.deepEqual(cornerStatus("loading", { kind: "working", text: "x" }), { label: "loading", tone: "accent" });
  assert.deepEqual(cornerStatus("error", { kind: "needs-you", text: "x" }), { label: "error", tone: "danger" });
  assert.deepEqual(cornerStatus("sending", { kind: "idle" }, true), { label: "sent", tone: "accent" });
  assert.equal(cornerToneColor("warning", "#123456"), "yellow");
  assert.equal(cornerToneColor("danger", "#123456"), "red");
  assert.equal(cornerToneColor("accent", "#123456"), "#123456");
  assert.equal(cornerToneColor("dim", "#123456"), undefined);
});

test("working spinner cycles through its frames", () => {
  assert.equal(workingSpinnerFrame(0), WORKING_SPINNER_FRAMES[0]);
  assert.equal(workingSpinnerFrame(1), WORKING_SPINNER_FRAMES[1]);
  assert.equal(workingSpinnerFrame(WORKING_SPINNER_FRAMES.length), WORKING_SPINNER_FRAMES[0]);
});

test("chromeRows reserves the activity line above the prompt only while it is visible", () => {
  assert.equal(activityLineRows({ kind: "idle" }), 0);
  assert.equal(activityLineRows({ kind: "working", text: "x" }), ACTIVITY_LINE_ROWS);
  assert.equal(activityLineRows({ kind: "needs-you", text: "x" }), ACTIVITY_LINE_ROWS);
  // blank row + activity line + blank row
  assert.equal(ACTIVITY_LINE_ROWS, 3);
  assert.equal(chromeRows(1, ACTIVITY_LINE_ROWS), chromeRows(1) + 3);
  assert.equal(chromeRows(3, 0), chromeRows(3));
  const rows = 24;
  assert.equal(
    transcriptInnerHeight(rows, 1, TRANSCRIPT_PAD_BOTTOM, ACTIVITY_LINE_ROWS),
    transcriptInnerHeight(rows, 1, TRANSCRIPT_PAD_BOTTOM) - ACTIVITY_LINE_ROWS,
  );
  // header + transcript + activity block (gap + line + gap) + prompt + gap + footer fill the terminal exactly
  assert.equal(
    transcriptInnerHeight(rows, 2, TRANSCRIPT_PAD_BOTTOM, ACTIVITY_LINE_ROWS) +
      TRANSCRIPT_PAD_BOTTOM +
      chromeRows(2, ACTIVITY_LINE_ROWS),
    rows,
  );
});

test("a stale snapshot from opening the chat does not pin working or needs you once the roster is polled", () => {
  const opened: Agent = { ...traktor, isRunning: true, awaitingUser: false };
  assert.equal(chatPresence(opened, [{ ...traktor, isRunning: false }], [], now).kind, "idle");
  // Before the first roster poll (bot not listed yet) the opening snapshot still counts.
  assert.equal(chatPresence(opened, [], [], now).kind, "working");
  const openedWaiting: Agent = { ...traktor, awaitingUser: true };
  assert.equal(chatPresence(openedWaiting, [{ ...traktor }], [], now).kind, "idle");
});
