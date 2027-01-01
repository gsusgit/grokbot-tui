import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { beforeEach, test } from "node:test";
import React from "react";
import chalk from "chalk";
import { render } from "ink";
import { MockHostClient, ADA_ID } from "../src/client/mock.ts";
import type { Agent, ChatTurn } from "../src/client/types.ts";
import { Chat, clearChatDrafts } from "../src/tui/Chat.tsx";
import { Picker } from "../src/tui/Picker.tsx";
import { parseChatCommand } from "../src/tui/commands.ts";
import {
  activeQuestionAtBottom,
  decorateQuestionLines,
  moveQuestionFocus,
  QUESTION_NAV_HINT,
} from "../src/tui/questionNav.ts";
import { exitConfirmActive, pressExitConfirm, EXIT_CONFIRM_MS } from "../src/tui/exitConfirm.ts";
import { latestMessageText, osc52Sequence, writeClipboardText } from "../src/tui/clipboardCopy.ts";
import { extractF2, onF2 } from "../src/tui/functionKeys.ts";
import { DISABLE_MOUSE, ENABLE_MOUSE } from "../src/tui/mouse.ts";

beforeEach(() => clearChatDrafts());

chalk.level = 3;

function fakeStreams(columns = 80, rows = 30) {
  const frames: string[] = [];
  const writes: string[] = [];
  const stdout: any = new EventEmitter();
  stdout.columns = columns;
  stdout.rows = rows;
  stdout.isTTY = true;
  stdout.write = (s: string) => {
    frames.push(s);
    writes.push(s);
    return true;
  };
  let pending = "";
  const stdin: any = new EventEmitter();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.setEncoding = () => stdin;
  stdin.resume = () => stdin;
  stdin.pause = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  stdin.read = () => {
    const p = pending;
    pending = "";
    return p || null;
  };
  const send = (data: string) => {
    pending += data;
    stdin.emit("readable");
  };
  return { frames, writes, stdout, stdin, send };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");

const questionTurn = (state: "open" | "answered" = "open"): ChatTurn => ({
  id: "q-1",
  entryId: "entry-q1",
  role: "assistant",
  speaker: "Ada",
  timestampMs: Date.now(),
  text: [
    "Question: Which layout?",
    "  1. Keep main-usage",
    "  2. Try Tuuxic",
    "  3. Something else",
    ...(state === "open" ? ["Type /answer <number>"] : ["Answered: Keep main-usage"]),
  ].join("\n"),
  card: {
    kind: "question",
    prompt: "Which layout?",
    options: [
      { label: "Keep main-usage", value: "keep" },
      { label: "Try Tuuxic", value: "tuuxic" },
      { label: "Something else", value: "other" },
    ],
    state,
  },
});

type MountOptions = { turns?: ChatTurn[]; agent?: Partial<Agent> };

function mountChat(options: MountOptions = {}) {
  const streams = fakeStreams();
  const client = new MockHostClient({
    transcripts: { [ADA_ID]: (options.turns ?? []) as never },
  });
  const answers: Array<{ entryId: string; value: string }> = [];
  const originalAnswer = client.answerQuestion.bind(client);
  client.answerQuestion = async (agentId: string, entryId: string, value: string) => {
    answers.push({ entryId, value });
    return originalAnswer(agentId, entryId, value);
  };
  let interrupts = 0;
  client.interrupt = async () => {
    interrupts += 1;
    return { hadActiveRun: true };
  };
  const agent = { id: ADA_ID, name: "Ada", isGroup: false, ...(options.agent ?? {}) } as Agent;
  let switched = 0;
  const instance = render(
    React.createElement(Chat, { client, agent, roster: [agent], onSwitch: () => { switched += 1; } }),
    { stdout: streams.stdout, stdin: streams.stdin, debug: true, patchConsole: false, exitOnCtrlC: false },
  );
  const last = () => stripAnsi([...streams.frames].reverse().find((f) => stripAnsi(f).trim().length > 0) ?? "");
  return {
    ...streams,
    instance,
    last,
    answers,
    switched: () => switched,
    interrupts: () => interrupts,
  };
}

// ---------- Question cards ----------

test("activeQuestionAtBottom: only an open question with options that is the last visible turn", () => {
  assert.deepEqual(activeQuestionAtBottom([questionTurn()]), { entryId: "entry-q1", optionCount: 3 });
  assert.equal(activeQuestionAtBottom([questionTurn("answered")]), null);
  const after: ChatTurn = { id: "u", role: "user", speaker: "you", text: "later" };
  assert.equal(activeQuestionAtBottom([questionTurn(), after]), null);
  const tool: ChatTurn = { id: "t", role: "tool", speaker: "tool", text: "" };
  assert.deepEqual(activeQuestionAtBottom([questionTurn(), tool]), { entryId: "entry-q1", optionCount: 3 });
  assert.equal(activeQuestionAtBottom([]), null);
});

test("moveQuestionFocus wraps around both ends", () => {
  assert.equal(moveQuestionFocus(0, 3, -1), 2);
  assert.equal(moveQuestionFocus(2, 3, 1), 0);
  assert.equal(moveQuestionFocus(0, 3, 1), 1);
});

test("decorateQuestionLines marks the focused option and swaps in the keyboard hint", () => {
  const lines = ["Question: Which layout?", "  1. Keep main-usage", "  2. Try Tuuxic", "      wrapped tail", "Type /answer <number>"];
  const out = decorateQuestionLines(lines, 1);
  assert.equal(out[1]!.text, "  1. Keep main-usage");
  assert.equal(out[2]!.text, "▸ 2. Try Tuuxic");
  assert.equal(out[2]!.focused, true);
  assert.equal(out[3]!.focused, true);
  assert.equal(out[4]!.text, QUESTION_NAV_HINT);
});

test("question card: Up/Down move the focused option, Enter answers it like /answer <n>", async () => {
  const chat = mountChat({ turns: [questionTurn()] });
  try {
    await sleep(300);
    let frame = chat.last();
    assert.match(frame, /▸ 1\. Keep main-usage/, "first option focused by default");
    assert.match(frame, /↑↓ select · Enter confirm/);
    chat.send("\x1b[B");
    await sleep(80);
    frame = chat.last();
    assert.match(frame, /▸ 2\. Try Tuuxic/);
    assert.doesNotMatch(frame, /▸ 1\./);
    chat.send("\x1b[B");
    await sleep(80);
    assert.match(chat.last(), /▸ 3\. Something else/);
    chat.send("\x1b[B");
    await sleep(80);
    assert.match(chat.last(), /▸ 1\. Keep main-usage/, "wraps to the first option");
    chat.send("\x1b[A");
    await sleep(80);
    assert.match(chat.last(), /▸ 3\. Something else/, "Up wraps to the last option");
    await sleep(60);
    chat.send("\r");
    await sleep(200);
    assert.deepEqual(chat.answers, [{ entryId: "entry-q1", value: "other" }]);
  } finally {
    chat.instance.unmount();
  }
});

test("question card: typing in the prompt restores normal Up/Down caret moves and /answer still works", async () => {
  const chat = mountChat({ turns: [questionTurn()] });
  try {
    await sleep(300);
    chat.send("hello");
    await sleep(80);
    assert.doesNotMatch(chat.last(), /▸/, "no focused option while typing");
    chat.send("\x1b[A"); // Up: caret to line start, not option change
    await sleep(60);
    chat.send("\x03"); // Ctrl+C clears the prompt
    await sleep(60);
    for (const ch of "/answer 2") chat.send(ch);
    await sleep(60);
    await sleep(60);
    chat.send("\r");
    await sleep(200);
    assert.deepEqual(chat.answers, [{ entryId: "entry-q1", value: "tuuxic" }]);
  } finally {
    chat.instance.unmount();
  }
});

// ---------- Esc ----------

test("Esc returns to the lobby while the bot is working", async () => {
  const chat = mountChat({
    turns: [{ id: "u1", role: "user", speaker: "you", text: "please improve the tagger", timestampMs: Date.now() }],
  });
  try {
    await sleep(300);
    assert.match(chat.last(), /working/);
    chat.send("\x1b");
    await sleep(120);
    assert.equal(chat.switched(), 1);
    assert.equal(chat.interrupts(), 0, "Esc does not interrupt the run");
  } finally {
    chat.instance.unmount();
  }
});

test("Esc returns to the lobby while the bot needs you (open question)", async () => {
  const chat = mountChat({ turns: [questionTurn()] });
  try {
    await sleep(300);
    assert.match(chat.last(), /needs you/);
    chat.send("\x1b");
    await sleep(120);
    assert.equal(chat.switched(), 1);
    assert.deepEqual(chat.answers, []);
  } finally {
    chat.instance.unmount();
  }
});

test("/stop interrupts the run explicitly", async () => {
  assert.deepEqual(parseChatCommand("/stop", []), { type: "stop" });
  const chat = mountChat({ agent: { isRunning: true } as never });
  try {
    await sleep(300);
    for (const ch of "/stop") chat.send(ch);
    await sleep(60);
    chat.send("\r");
    await sleep(150);
    assert.equal(chat.interrupts(), 1);
    assert.equal(chat.switched(), 0);
  } finally {
    chat.instance.unmount();
  }
});

// ---------- Copy & select mode ----------

test("/copy commands parse", () => {
  assert.deepEqual(parseChatCommand("/copy", []), { type: "copy", which: "assistant" });
  assert.deepEqual(parseChatCommand("/copy user", []), { type: "copy", which: "user" });
  assert.equal(parseChatCommand("/copy nope", [])?.type, "invalid");
  assert.deepEqual(parseChatCommand("/select", []), { type: "select" });
});

test("latestMessageText picks the latest user / assistant message, skipping cards", () => {
  const turns: ChatTurn[] = [
    { id: "1", role: "user", speaker: "you", text: "first" },
    { id: "2", role: "assistant", speaker: "Ada", text: "reply one" },
    { id: "3", role: "user", speaker: "you", text: "second" },
    questionTurn(),
  ];
  assert.equal(latestMessageText(turns, "assistant"), "reply one");
  assert.equal(latestMessageText(turns, "user"), "second");
});

test("writeClipboardText falls back through wl-copy, xclip, xsel and OSC 52", async () => {
  const calls: string[] = [];
  const fail = async (file: string) => {
    calls.push(file);
    return false;
  };
  let osc = "";
  const writer = await writeClipboardText("hi", {
    run: fail,
    env: { WAYLAND_DISPLAY: "wayland-1" },
    writeOsc52: (s) => {
      osc = s;
    },
  });
  assert.equal(writer, "osc52");
  assert.deepEqual(calls, ["wl-copy"]);
  assert.equal(osc, osc52Sequence("hi"));
  assert.equal(osc52Sequence("hi"), "\x1b]52;c;aGk=\x07");

  const ok = await writeClipboardText("hi", {
    run: async (file) => file === "xclip",
    env: { DISPLAY: ":0" },
  });
  assert.equal(ok, "xclip");
});

test("extractF2 strips F2 encodings and notifies listeners", () => {
  let hits = 0;
  const off = onF2(() => {
    hits += 1;
  });
  assert.equal(extractF2("\x1b[12~"), "");
  assert.equal(extractF2("a\x1bOQb"), "ab");
  assert.equal(extractF2("\x1b[12;2~"), "");
  assert.equal(extractF2("\x1b[A"), "\x1b[A");
  off();
  assert.equal(hits, 3);
  extractF2("\x1b[12~");
  assert.equal(hits, 3, "unsubscribed listener not called");
});

test("Alt+S and /select toggle mouse capture off and on, with a footer indicator", async () => {
  const chat = mountChat();
  try {
    await sleep(300);
    assert.ok(chat.writes.includes(ENABLE_MOUSE), "mouse enabled on mount");
    chat.send("\x1bs");
    await sleep(100);
    assert.equal(chat.writes[chat.writes.length - 1] === DISABLE_MOUSE || chat.writes.includes(DISABLE_MOUSE), true);
    assert.match(chat.last(), /select mode/i);
    const disabledAt = chat.writes.lastIndexOf(DISABLE_MOUSE);
    chat.send("\x1bs");
    await sleep(100);
    assert.ok(chat.writes.slice(disabledAt + 1).includes(ENABLE_MOUSE), "mouse re-enabled");
    assert.doesNotMatch(chat.last(), /select mode/i);
    for (const ch of "/select") chat.send(ch);
    await sleep(60);
    chat.send("\r");
    await sleep(120);
    assert.match(chat.last(), /select mode/i);
  } finally {
    chat.instance.unmount();
  }
});

test("Alt+C copies the prompt when non-empty, otherwise the latest reply; /copy user copies the latest user message", async () => {
  const savedPath = process.env.PATH;
  const savedWayland = process.env.WAYLAND_DISPLAY;
  const savedDisplay = process.env.DISPLAY;
  process.env.PATH = "/nonexistent-grok-tui-test";
  delete process.env.WAYLAND_DISPLAY;
  delete process.env.DISPLAY;
  const turns: ChatTurn[] = [
    { id: "1", role: "user", speaker: "you", text: "my question", timestampMs: 1 },
    { id: "2", role: "assistant", speaker: "Ada", text: "bot reply", timestampMs: 2 },
  ];
  const chat = mountChat({ turns });
  const oscPayload = (text: string) => osc52Sequence(text);
  try {
    await sleep(300);
    chat.send("\x1bc");
    await sleep(150);
    assert.ok(chat.writes.some((w) => w.includes(oscPayload("bot reply"))), "empty prompt copies latest reply");
    assert.match(chat.last(), /Copied latest reply/);

    chat.send("draft");
    await sleep(60);
    chat.send("\x1bc");
    await sleep(150);
    assert.ok(chat.writes.some((w) => w.includes(oscPayload("draft"))), "non-empty prompt copies the prompt");
    assert.match(chat.last(), /draft/, "copying keeps the prompt text");

    chat.send("\x03"); // clear prompt
    await sleep(60);
    for (const ch of "/copy user") chat.send(ch);
    await sleep(60);
    chat.send("\r");
    await sleep(150);
    assert.ok(chat.writes.some((w) => w.includes(oscPayload("my question"))), "/copy user copies latest user message");
  } finally {
    chat.instance.unmount();
    process.env.PATH = savedPath;
    if (savedWayland != null) process.env.WAYLAND_DISPLAY = savedWayland;
    if (savedDisplay != null) process.env.DISPLAY = savedDisplay;
  }
});

// ---------- Ctrl+C ----------

test("exit confirm state: second press within the window exits, later press re-arms", () => {
  assert.deepEqual(pressExitConfirm(null, 1000), { exit: false, armedAt: 1000 });
  assert.deepEqual(pressExitConfirm(1000, 1500), { exit: true, armedAt: null });
  assert.deepEqual(pressExitConfirm(1000, 1000 + EXIT_CONFIRM_MS + 1), { exit: false, armedAt: 1000 + EXIT_CONFIRM_MS + 1 });
  assert.equal(exitConfirmActive(1000, 1000 + EXIT_CONFIRM_MS), true);
});

test("chat: Ctrl+C clears a non-empty prompt; empty prompt needs a second Ctrl+C to exit", async () => {
  const chat = mountChat();
  try {
    await sleep(300);
    chat.send("some text");
    await sleep(60);
    chat.send("\x03");
    await sleep(80);
    assert.doesNotMatch(chat.last(), /some text/);
    assert.match(chat.last(), /Type a message…/);
    assert.doesNotMatch(chat.last(), /Press Ctrl\+C again to exit/, "clearing does not arm exit");

    chat.send("\x03");
    await sleep(80);
    assert.match(chat.last(), /Press Ctrl\+C again to exit/);
    chat.send("x");
    await sleep(80);
    assert.doesNotMatch(chat.last(), /Press Ctrl\+C again to exit/, "typing disarms");
    chat.send("\x03"); // clears "x"
    await sleep(60);
    chat.send("\x03");
    await sleep(80);
    assert.match(chat.last(), /Press Ctrl\+C again to exit/);
    await sleep(EXIT_CONFIRM_MS + 200);
    assert.doesNotMatch(chat.last(), /Press Ctrl\+C again to exit/, "timer disarms");
  } finally {
    chat.instance.unmount();
  }
});

test("lobby: first Ctrl+C arms, second Ctrl+C exits", async () => {
  const streams = fakeStreams();
  const instance = render(
    React.createElement(Picker, { agents: [{ id: ADA_ID, name: "Ada", isGroup: false }], onSelect: () => {}, onRefresh: () => {} }),
    { stdout: streams.stdout, stdin: streams.stdin, debug: true, patchConsole: false, exitOnCtrlC: false },
  );
  const last = () => stripAnsi([...streams.frames].reverse().find((f) => stripAnsi(f).trim().length > 0) ?? "");
  try {
    await sleep(150);
    streams.send("\x03");
    await sleep(80);
    assert.match(last(), /Press Ctrl\+C again to exit/);
    let exited = false;
    void instance.waitUntilExit().then(() => {
      exited = true;
    });
    streams.send("\x03");
    await sleep(120);
    assert.equal(exited, true);
  } finally {
    instance.unmount();
  }
});
